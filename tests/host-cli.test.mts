// Tests for cli/mutation-harness: host launcher configuration, container
// lifecycle, concurrency caps, engine commands, version report and update,
// using fake git/podman/curl on a controlled PATH.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const CLI = new URL("../cli/mutation-harness", import.meta.url);
const INSTALL_SH = new URL("../cli/install.sh", import.meta.url);

const DIGEST_HEX = "a".repeat(64);
const OLD_DIGEST_HEX = "b".repeat(64);
const NEW_DIGEST_HEX = "c".repeat(64);
const IMAGE = `ghcr.io/markstanden/mutation-harness-node:v1.2.3@sha256:${DIGEST_HEX}`;
const OLD_IMAGE = `ghcr.io/markstanden/mutation-harness-node:v1.0.0@sha256:${OLD_DIGEST_HEX}`;
const REPO = "ghcr.io/markstanden/mutation-harness-node";
const DOTNET_REPO = "ghcr.io/markstanden/mutation-harness-dotnet";
const CONFIG_PATH = "tools/mutation/mutation-harness.config.json";

const CONFIG = {
  schemaVersion: 1,
  image: IMAGE,
  coverage: { command: "npm run test:coverage" },
  stryker: {
    cwd: ".",
    command: "stryker run tools/mutation/stryker.config.mts",
    report: ".mutation-testing/report.json",
  },
};

const TAP_STRYKER = {
  cwd: ".",
  runner: "tap",
  testGlobs: ["tests/**/*.test.ts"],
  mutate: ["src/**/*.ts"],
};

const DOTNET_TARGETS = [
  {
    name: "Core",
    testProjectDir: "tests/Core.Tests",
    strykerConfig: { "stryker-config": { project: "Core.csproj" } },
  },
];

const NODE_DEFAULT_DOTNET_TRIAL = {
  schemaVersion: 3,
  setups: {
    default: { stryker: TAP_STRYKER },
    trial: { extends: "default", dotnet: DOTNET_TARGETS },
  },
};

const DOTNET_DEFAULT_NODE_TRIAL = {
  schemaVersion: 3,
  setups: {
    default: { stryker: TAP_STRYKER, dotnet: DOTNET_TARGETS },
    trial: { stryker: TAP_STRYKER },
  },
};

const DOTNET_DEFAULT_INHERITING_TRIAL = {
  schemaVersion: 3,
  setups: {
    default: { stryker: TAP_STRYKER, dotnet: DOTNET_TARGETS },
    trial: { extends: "default" },
  },
};

const FAKE_PODMAN = `#!/usr/bin/env bash
set -euo pipefail
{
    printf 'CALL\\n'
    for arg in "$@"; do
        printf 'ARG:%s\\n' "$arg"
    done
} >> "$FAKE_PODMAN_LOG"
case "\${1:-}" in
    image)
        if [ "\${2:-}" = "inspect" ]; then
            if [ "\${FAKE_IMAGE_MISSING:-0}" = "1" ]; then exit 1; fi
            if [ -n "\${FAKE_REPO_DIGEST:-}" ]; then
                printf '%s\\n' "\${FAKE_REPO_DIGEST}"
            fi
            exit 0
        fi
        ;;
    container)
        if [ "\${2:-}" = "inspect" ]; then
            if [ "\${FAKE_CONTAINER_EXISTS:-0}" = "1" ]; then exit 0; fi
            exit 1
        fi
        ;;
    inspect)
        if [ "\${FAKE_INSPECT_FAIL:-0}" = "1" ]; then exit 1; fi
        printf '%s\\n' "\${FAKE_RUNNING:-false}"
        exit 0
        ;;
    rm)
        if [ "\${FAKE_RM_FAIL:-0}" = "1" ]; then exit 1; fi
        exit 0
        ;;
    pull)
        exit "\${FAKE_PULL_STATUS:-0}"
        ;;
    run)
        exit "\${FAKE_RUN_STATUS:-0}"
        ;;
esac
exit 0
`;

const FAKE_GIT = `#!/usr/bin/env bash
set -euo pipefail
case "$*" in
    *"ls-remote"*)
        if [ -n "\${FAKE_GIT_TAGS:-}" ]; then
            printf '%s\\n' "\${FAKE_GIT_TAGS}"
            exit 0
        fi
        exit 1
        ;;
    *"rev-parse --show-toplevel"*)
        if [ -n "\${FAKE_GIT_ROOT:-}" ] && [[ "$*" == *"\${FAKE_GIT_ROOT}"* ]]; then
            printf '%s\\n' "\${FAKE_GIT_ROOT}"
            exit 0
        fi
        exit 1
        ;;
    *"rev-parse HEAD"*)
        printf '%s\\n' "\${FAKE_GIT_HEAD:-0000000000000000000000000000000000000000}"
        exit 0
        ;;
esac
exit 1
`;

const FAKE_CURL = `#!/usr/bin/env bash
set -euo pipefail
if [ "\${FAKE_CURL_FAIL:-0}" = "1" ]; then
    exit 1
fi
dest=""
url=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        -o)
            dest="$2"
            shift 2
            ;;
        -*)
            shift
            ;;
        *)
            url="$1"
            shift
            ;;
    esac
done
if [ -z "\${dest}" ] || [ -z "\${FAKE_REMOTE_DIR:-}" ]; then
    exit 1
fi
case "\${url}" in
    */cli/install.sh)
        cp "\${FAKE_REMOTE_DIR}/install.sh" "\${dest}"
        ;;
    */cli/mutation-harness)
        cp "\${FAKE_REMOTE_DIR}/mutation-harness" "\${dest}"
        ;;
    *)
        exit 1
        ;;
esac
`;

interface Workspace {
  readonly root: string;
  readonly binDir: string;
  readonly hostTmp: string;
  readonly logPath: string;
  readonly remoteDir: string;
  readonly configPath: string;
  readonly env: NodeJS.ProcessEnv;
  run(
    args?: readonly string[],
    env?: Record<string, string>,
  ): {
    status: number;
    stdout: string;
    stderr: string;
    calls: { args: string[] }[];
  };
  readConfig(): Record<string, unknown>;
  writeConfig(config: unknown, path?: string): void;
}

// Why use real filesystem and subprocess here: the host launcher is bash; a temp consumer layout with fake git/podman/curl on a controlled PATH exercises its real argv, config and lifecycle contract.
function makeWorkspace({
  config = CONFIG,
  configPath = CONFIG_PATH,
}: {
  config?: unknown;
  configPath?: string;
} = {}): Workspace {
  const rawRoot = mkdtempSync(join(tmpdir(), "mutation-harness-host-cli-"));
  const root = realpathSync(rawRoot);
  const toolDir = join(root, "tools", "mutation");
  mkdirSync(toolDir, { recursive: true });
  const configHostPath = join(root, configPath);
  writeFileSync(
    configHostPath,
    typeof config === "string"
      ? `${config}\n`
      : `${JSON.stringify(config, null, 4)}\n`,
  );
  const binDir = join(root, "bin");
  mkdirSync(binDir);
  const cliPath = join(binDir, "mutation-harness");
  copyFileSync(CLI, cliPath);
  chmodSync(cliPath, 0o755);
  const remoteDir = join(root, "remote");
  mkdirSync(remoteDir);
  copyFileSync(INSTALL_SH, join(remoteDir, "install.sh"));
  copyFileSync(CLI, join(remoteDir, "mutation-harness"));
  for (const [name, content] of [
    ["podman", FAKE_PODMAN],
    ["docker", FAKE_PODMAN],
    ["git", FAKE_GIT],
    ["curl", FAKE_CURL],
  ] as const) {
    writeFileSync(join(binDir, name), content, { mode: 0o755 });
  }
  const hostTmp = join(root, "host-tmp");
  const logPath = join(root, "podman.log");
  const env: NodeJS.ProcessEnv = {
    PATH: `${binDir}:${dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: join(root, "home"),
    MUTATION_AUDIT_HOST_TMP: hostTmp,
    FAKE_PODMAN_LOG: logPath,
    FAKE_GIT_ROOT: root,
    FAKE_REMOTE_DIR: remoteDir,
    MUTATION_HARNESS_BIN_DIR: binDir,
  };
  return {
    root,
    binDir,
    hostTmp,
    logPath,
    remoteDir,
    configPath: configHostPath,
    env,
    run(args = [], extraEnv = {}) {
      const result = spawnSync(cliPath, [...args], {
        cwd: root,
        env: { ...env, ...extraEnv },
        encoding: "utf8",
      });
      const calls = existsSync(logPath)
        ? parseCalls(readFileSync(logPath, "utf8"))
        : [];
      return {
        status: result.status ?? 1,
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
        calls,
      };
    },
    readConfig() {
      return JSON.parse(readFileSync(configHostPath, "utf8")) as Record<
        string,
        unknown
      >;
    },
    writeConfig(next, path = configPath) {
      writeFileSync(
        join(root, path),
        typeof next === "string" ? next : `${JSON.stringify(next, null, 4)}\n`,
      );
    },
  };
}

function parseCalls(log: string): { args: string[] }[] {
  const calls: { args: string[] }[] = [];
  let current: string[] | null = null;
  for (const line of log.split("\n")) {
    if (line === "CALL") {
      if (current !== null) {
        calls.push({ args: current });
      }
      current = [];
      continue;
    }
    if (line.startsWith("ARG:") && current !== null) {
      current.push(line.slice(4));
    }
  }
  if (current !== null) {
    calls.push({ args: current });
  }
  return calls;
}

function workspaceFor(
  t: { after(fn: () => void): void },
  options: Parameters<typeof makeWorkspace>[0] = {},
): Workspace {
  const workspace = makeWorkspace(options);
  t.after(() => rmSync(workspace.root, { recursive: true, force: true }));
  return workspace;
}

function argAfter(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
}

function runCall(result: { calls: { args: string[] }[] }): string[] {
  return result.calls.find((call) => call.args[0] === "run")?.args ?? [];
}

test("host launcher --help prints usage without calling podman", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["--help"]);

  // Assert
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^usage: mutation-harness /u);
  assert.equal(result.calls.length, 0);
});

test("host launcher rejects an unknown command", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["frobnicate"]);

  // Assert
  assert.equal(result.status, 2);
  assert.match(result.stderr, /unknown command: frobnicate/u);
  assert.equal(result.calls.length, 0);
});

// Why not use property here: fixed invalid concurrency strings pin the bash regex boundary, not a generated numeric law.
for (const invalid of ["-1", "0", "abc", "08", " 4", "4 "]) {
  test(`host launcher rejects invalid concurrency ${JSON.stringify(invalid)} before podman`, (t) => {
    // Arrange
    const workspace = workspaceFor(t);

    // Act
    const result = workspace.run(["audit"], {
      MUTATION_CONCURRENCY: invalid,
    });

    // Assert
    assert.equal(result.status, 2);
    assert.match(
      result.stderr,
      /^MUTATION_CONCURRENCY must be a positive integer; got: /u,
    );
    assert.equal(result.calls.length, 0);
  });
}

test("host launcher audit runs detached with the configured image", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit"]);

  // Assert
  assert.equal(result.status, 0);
  assert.deepEqual(
    result.calls.map((call) => call.args[0]),
    ["image", "container", "run"],
  );
  const runArgs = runCall(result);
  assert.equal(runArgs[0], "run");
  assert.equal(runArgs.includes("-d"), true);
  assert.equal(runArgs.includes("--rm"), false);
  assert.equal(runArgs.includes(IMAGE), true);
  assert.deepEqual(runArgs.slice(-3), ["audit", "--config", CONFIG_PATH]);
  assert.match(result.stdout, /started mutation-audit; follow logs:/u);
  assert.match(
    result.stdout,
    /stop gracefully: podman stop -t 120 mutation-audit/u,
  );
});

test("host launcher audit applies default concurrency caps", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit"]);

  // Assert
  assert.equal(result.status, 0);
  const runArgs = runCall(result);
  assert.equal(runArgs.includes("--cpus=4"), true);
  assert.equal(runArgs.includes("--memory=4g"), true);
  assert.equal(runArgs.includes("--memory-swap=4g"), true);
  assert.equal(runArgs.includes("--pids-limit=2048"), true);
  assert.equal(runArgs.includes("MUTATION_CONCURRENCY=4"), true);
});

test("host launcher audit mounts the checkout with isolated user mapping", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit"]);

  // Assert
  assert.equal(result.status, 0);
  const runArgs = runCall(result);
  assert.equal(runArgs.includes(`${workspace.root}:/work:rw`), true);
  assert.equal(runArgs.includes(`${workspace.hostTmp}:/mutation-tmp:rw`), true);
  assert.equal(runArgs.includes("TMPDIR=/mutation-tmp"), true);
  assert.equal(runArgs.includes("HOME=/tmp"), true);
  assert.equal(runArgs.includes("--init"), true);
  assert.equal(runArgs.includes("--userns=keep-id"), true);
  assert.match(argAfter(runArgs, "--user") ?? "", /^\d+:\d+$/u);
  assert.equal(argAfter(runArgs, "--name"), "mutation-audit");
  assert.equal(existsSync(workspace.hostTmp), true);
});

test("host launcher concurrency sixteen scales caps from the setting", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit"], { MUTATION_CONCURRENCY: "16" });

  // Assert
  assert.equal(result.status, 0);
  const runArgs = runCall(result);
  assert.equal(runArgs.includes("--cpus=16"), true);
  assert.equal(runArgs.includes("--memory=16g"), true);
  assert.equal(runArgs.includes("--memory-swap=16g"), true);
  assert.equal(runArgs.includes("--pids-limit=8192"), true);
  assert.equal(runArgs.includes("MUTATION_CONCURRENCY=16"), true);
});

test("host launcher audit --foreground --force builds an attached force command", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit", "--foreground", "--force"]);

  // Assert
  assert.equal(result.status, 0);
  const runArgs = runCall(result);
  assert.equal(runArgs.includes("--rm"), true);
  assert.equal(runArgs.includes("-d"), false);
  assert.deepEqual(runArgs.slice(-4), [
    "audit",
    "--config",
    CONFIG_PATH,
    "--force",
  ]);
  assert.equal(result.stdout, "");
});

test("host launcher -f --dry runs only the dry command without force", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["dry", "-f", "--force"]);

  // Assert
  assert.equal(result.status, 0);
  const runArgs = runCall(result);
  assert.equal(runArgs.includes("--rm"), true);
  assert.deepEqual(runArgs.slice(-3), ["dry", "--config", CONFIG_PATH]);
  assert.equal(runArgs.includes("--force"), false);
});

test("host launcher audit honours a custom --config path", (t) => {
  // Arrange
  const customPath = "tools/mutation/alt.json";
  const workspace = workspaceFor(t, {
    configPath: customPath,
    config: { ...CONFIG, image: OLD_IMAGE },
  });

  // Act
  const result = workspace.run([
    "audit",
    "--config",
    customPath,
    "--foreground",
  ]);

  // Assert
  assert.equal(result.status, 0);
  const runArgs = runCall(result);
  assert.equal(runArgs.includes(OLD_IMAGE), true);
  assert.deepEqual(runArgs.slice(-3), ["audit", "--config", customPath]);
});

test("host launcher unpinned config reports the latest default", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { schemaVersion: 1 },
  });

  // Act
  const result = workspace.run(["audit", "--foreground"]);

  // Assert
  assert.equal(result.status, 0);
  assert.match(
    result.stderr,
    /no image pin in tools\/mutation\/mutation-harness\.config\.json; using .*:latest/u,
  );
  const runArgs = runCall(result);
  assert.equal(
    runArgs.includes("ghcr.io/markstanden/mutation-harness-node:latest"),
    true,
  );
});

test("host launcher rejects an explicit latest image pin before podman", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: {
      schemaVersion: 1,
      image: "ghcr.io/markstanden/mutation-harness-node:latest",
    },
  });

  // Act
  const result = workspace.run(["audit"]);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /omit "image" to use latest/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher rejects a non-digest image pin before podman", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: {
      schemaVersion: 1,
      image: "ghcr.io/markstanden/mutation-harness-node:v1.2.3",
    },
  });

  // Act
  const result = workspace.run(["audit"]);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /digest-pinned reference/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher refuses when the named container is already running", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit"], {
    FAKE_CONTAINER_EXISTS: "1",
    FAKE_RUNNING: "true",
  });

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /already running/u);
  assert.equal(
    result.calls.some((call) => call.args[0] === "run"),
    false,
  );
});

test("host launcher removes a stale stopped container before running", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit"], {
    FAKE_CONTAINER_EXISTS: "1",
    FAKE_RUNNING: "false",
  });

  // Assert
  assert.equal(result.status, 0);
  assert.deepEqual(
    result.calls.map((call) => call.args[0]),
    ["image", "container", "inspect", "rm", "run"],
  );
});

test("host launcher fails when inspecting the existing container fails", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit"], {
    FAKE_CONTAINER_EXISTS: "1",
    FAKE_INSPECT_FAIL: "1",
  });

  // Assert
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /failed to inspect mutation container mutation-audit/u,
  );
  assert.equal(
    result.calls.some((call) => call.args[0] === "run"),
    false,
  );
});

test("host launcher fails when removing a stale container fails", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit"], {
    FAKE_CONTAINER_EXISTS: "1",
    FAKE_RUNNING: "false",
    FAKE_RM_FAIL: "1",
  });

  // Assert
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /failed to remove stale mutation container mutation-audit/u,
  );
  assert.equal(
    result.calls.some((call) => call.args[0] === "run"),
    false,
  );
});

test("host launcher fails for a missing image with a pull hint", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit"], { FAKE_IMAGE_MISSING: "1" });

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /missing image .*; pull it with: podman pull /u);
  assert.equal(result.calls.length, 1);
});

test("host launcher applies container and temp path overrides", (t) => {
  // Arrange
  const workspace = workspaceFor(t);
  const customTmp = `${workspace.root}/custom-tmp`;

  // Act
  const result = workspace.run(["audit"], {
    MUTATION_CONTAINER: "custom-audit",
    MUTATION_AUDIT_HOST_TMP: customTmp,
  });

  // Assert
  assert.equal(result.status, 0);
  const runArgs = runCall(result);
  assert.equal(argAfter(runArgs, "--name"), "custom-audit");
  assert.equal(runArgs.includes(`${customTmp}:/mutation-tmp:rw`), true);
  assert.equal(existsSync(customTmp), true);
  assert.match(result.stdout, /started custom-audit; follow logs:/u);
});

test("host launcher foreground propagates the podman run status", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit", "--foreground"], {
    FAKE_RUN_STATUS: "7",
  });

  // Assert
  assert.equal(result.status, 7);
});

test("host launcher detached propagates the podman run status", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit"], { FAKE_RUN_STATUS: "6" });

  // Assert
  assert.equal(result.status, 6);
  assert.equal(result.stdout, "");
});

for (const command of ["summary", "baseline", "validate-config"] as const) {
  test(`host launcher ${command} runs an ephemeral container command`, (t) => {
    // Arrange
    const workspace = workspaceFor(t);

    // Act
    const result = workspace.run([command]);

    // Assert
    assert.equal(result.status, 0);
    assert.deepEqual(
      result.calls.map((call) => call.args[0]),
      ["image", "run"],
    );
    const runArgs = runCall(result);
    assert.deepEqual(runArgs.slice(0, 2), ["run", "--rm"]);
    assert.equal(runArgs.includes("-d"), false);
    assert.equal(runArgs.includes("--name"), false);
    assert.equal(runArgs.includes("--init"), false);
    assert.equal(runArgs.includes(`${workspace.root}:/work:rw`), true);
    assert.equal(runArgs.includes(IMAGE), true);
    assert.deepEqual(runArgs.slice(-3), [command, "--config", CONFIG_PATH]);
  });
}

test("host launcher compare rejects missing operands with usage", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["compare", "before.json"]);

  // Assert
  assert.equal(result.status, 2);
  assert.match(result.stderr, /^usage: compare /u);
  assert.equal(result.calls.length, 0);
});

test("host launcher compare forwards report paths to the engine", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run([
    "compare",
    ".mutation-testing/before.json",
    ".mutation-testing/after.json",
    "out",
  ]);

  // Assert
  assert.equal(result.status, 0);
  const runArgs = runCall(result);
  assert.deepEqual(runArgs.slice(-4), [
    "compare",
    ".mutation-testing/before.json",
    ".mutation-testing/after.json",
    "out",
  ]);
});

test("host launcher uses docker without the podman-only userns flag", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit", "--foreground"], {
    MUTATION_ENGINE: "docker",
  });

  // Assert
  assert.equal(result.status, 0, result.stderr);
  const runArgs = runCall(result);
  assert.equal(runArgs.includes("--userns=keep-id"), false);
  assert.equal(runArgs.includes("--rm"), true);
});

test("host launcher unpinned dotnet config uses latest dotnet image", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: {
      schemaVersion: 1,
      dotnet: [
        {
          name: "Core",
          testProjectDir: "tests/Example.Core.Tests",
          configPath: "tools/mutation/stryker-core.json",
        },
      ],
    },
  });

  // Act
  const result = workspace.run(["audit", "--foreground"]);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stderr,
    `mutation-harness: no image pin in ${CONFIG_PATH}; using ${DOTNET_REPO}:latest\n`,
  );
  const runArgs = runCall(result);
  assert.equal(runArgs.includes(`${DOTNET_REPO}:latest`), true);
});

test("host launcher unpinned schema v3 config uses node image for the default setup", (t) => {
  // Arrange
  const workspace = workspaceFor(t, { config: NODE_DEFAULT_DOTNET_TRIAL });

  // Act
  const result = workspace.run(["audit", "--foreground"]);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stderr,
    `mutation-harness: no image pin in ${CONFIG_PATH}; using ${REPO}:latest\n`,
  );
  const runArgs = runCall(result);
  assert.equal(runArgs.includes(`${REPO}:latest`), true);
});

test("host launcher unpinned schema v3 config uses dotnet image for a named setup with dotnet", (t) => {
  // Arrange
  const workspace = workspaceFor(t, { config: NODE_DEFAULT_DOTNET_TRIAL });

  // Act
  const result = workspace.run(["audit", "--foreground", "--setup", "trial"]);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stderr,
    `mutation-harness: no image pin in ${CONFIG_PATH}; using ${DOTNET_REPO}:latest\n`,
  );
  const runArgs = runCall(result);
  assert.equal(runArgs.includes(`${DOTNET_REPO}:latest`), true);
});

test("host launcher unpinned schema v3 config uses node image for a standalone named setup", (t) => {
  // Arrange
  const workspace = workspaceFor(t, { config: DOTNET_DEFAULT_NODE_TRIAL });

  // Act
  const result = workspace.run(["summary", "--setup", "trial"]);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stderr,
    `mutation-harness: no image pin in ${CONFIG_PATH}; using ${REPO}:latest\n`,
  );
  const runArgs = runCall(result);
  assert.equal(runArgs.includes(`${REPO}:latest`), true);
});

test("host launcher unpinned schema v3 config uses dotnet image for a setup inheriting dotnet", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: DOTNET_DEFAULT_INHERITING_TRIAL,
  });

  // Act
  const result = workspace.run(["baseline", "--setup=trial"]);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stderr,
    `mutation-harness: no image pin in ${CONFIG_PATH}; using ${DOTNET_REPO}:latest\n`,
  );
  const runArgs = runCall(result);
  assert.equal(runArgs.includes(`${DOTNET_REPO}:latest`), true);
});

test("host launcher unpinned schema v3 config uses dotnet image for the dotnet default setup", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: DOTNET_DEFAULT_INHERITING_TRIAL,
  });

  // Act
  const result = workspace.run(["audit", "--foreground"]);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stderr,
    `mutation-harness: no image pin in ${CONFIG_PATH}; using ${DOTNET_REPO}:latest\n`,
  );
  const runArgs = runCall(result);
  assert.equal(runArgs.includes(`${DOTNET_REPO}:latest`), true);
});

test("host launcher summary honours a custom --config path", (t) => {
  // Arrange
  const customPath = "tools/mutation/alt.json";
  const workspace = workspaceFor(t, {
    configPath: customPath,
    config: { ...CONFIG, image: OLD_IMAGE },
  });

  // Act
  const result = workspace.run(["summary", "--config", customPath]);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  const runArgs = runCall(result);
  assert.deepEqual(runArgs.slice(-3), ["summary", "--config", customPath]);
});

test("host launcher audit rejects --config without a path", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit", "--config"]);

  // Assert
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--config requires a path/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher dry --help prints usage without calling podman", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["dry", "--help"]);

  // Assert
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^usage: mutation-harness /u);
  assert.equal(result.calls.length, 0);
});

test("host launcher compare --help prints usage without calling podman", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["compare", "--help"]);

  // Assert
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^usage: mutation-harness /u);
  assert.equal(result.calls.length, 0);
});

test("host launcher version reports no image outside a repository", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["--version"], { FAKE_GIT_ROOT: "" });

  // Assert
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "mutation-harness unknown\nimage none\n");
});

test("host launcher version reports an unpinned dotnet default", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: {
      schemaVersion: 1,
      dotnet: [
        {
          name: "Core",
          testProjectDir: "tests/Example.Core.Tests",
          configPath: "tools/mutation/stryker-core.json",
        },
      ],
    },
  });

  // Act
  const result = workspace.run(["version"]);

  // Assert
  assert.equal(result.status, 0);
  assert.equal(
    result.stdout,
    `mutation-harness unknown\nimage ${DOTNET_REPO}:latest (unpinned)\n`,
  );
});

test("host launcher version reports the schema v3 default setup image", (t) => {
  // Arrange
  const workspace = workspaceFor(t, { config: NODE_DEFAULT_DOTNET_TRIAL });

  // Act
  const result = workspace.run(["version"]);

  // Assert
  assert.equal(result.status, 0);
  assert.equal(
    result.stdout,
    `mutation-harness unknown\nimage ${REPO}:latest (unpinned)\n`,
  );
});

test("host launcher version reports a schema v3 dotnet default setup image", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: DOTNET_DEFAULT_INHERITING_TRIAL,
  });

  // Act
  const result = workspace.run(["version"]);

  // Assert
  assert.equal(result.status, 0);
  assert.equal(
    result.stdout,
    `mutation-harness unknown\nimage ${DOTNET_REPO}:latest (unpinned)\n`,
  );
});

test("host launcher version reports an invalid pin", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { schemaVersion: 1, image: "ghcr.io/example/image:latest" },
  });

  // Act
  const result = workspace.run(["version"]);

  // Assert
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "mutation-harness unknown\nimage invalid\n");
});

test("host launcher version reports the launcher revision and image pin", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["--version"]);

  // Assert
  assert.equal(result.status, 0);
  assert.equal(result.stdout, `mutation-harness unknown\nimage ${IMAGE}\n`);
  assert.equal(result.calls.length, 0);
});

test("host launcher update latest pins the newest release tag digest", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { ...CONFIG, image: OLD_IMAGE },
  });
  const newPin = `${REPO}:v1.2.0@sha256:${NEW_DIGEST_HEX}`;
  const env = {
    FAKE_GIT_TAGS: `1111111111111111111111111111111111111111\trefs/tags/v1.2.0\n2222222222222222222222222222222222222222\trefs/tags/v1.1.0`,
    FAKE_REPO_DIGEST: `${REPO}@sha256:${NEW_DIGEST_HEX}`,
  };

  // Act
  const result = workspace.run(["update", "latest"], env);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(workspace.readConfig().image, newPin);
  assert.deepEqual(workspace.readConfig().coverage, CONFIG.coverage);
  const pullCall = result.calls.find((call) => call.args[0] === "pull");
  assert.deepEqual(pullCall?.args, ["pull", `${REPO}:v1.2.0`]);
  assert.match(result.stdout, /working-tree change — commit it/u);
  assert.match(
    result.stdout,
    new RegExp(newPin.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "u"),
  );
});

test("host launcher update installs the launcher at the release tag", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { ...CONFIG, image: OLD_IMAGE },
  });
  const env = {
    FAKE_GIT_TAGS: "1111111111111111111111111111111111111111\trefs/tags/v1.2.0",
    FAKE_REPO_DIGEST: `${REPO}@sha256:${NEW_DIGEST_HEX}`,
  };
  workspace.run(["update", "latest"], env);

  // Act
  const version = workspace.run(["--version"], {
    FAKE_GIT_TAGS: env.FAKE_GIT_TAGS,
  });

  // Assert
  assert.equal(version.status, 0);
  assert.match(version.stdout, /^mutation-harness v1\.2\.0\n/u);
});

test("host launcher update pins an unpinned config on the default node image", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { schemaVersion: 1 },
  });
  const env = {
    FAKE_GIT_TAGS: "4444444444444444444444444444444444444444\trefs/tags/v1.2.0",
    FAKE_REPO_DIGEST: `${REPO}@sha256:${NEW_DIGEST_HEX}`,
  };

  // Act
  const result = workspace.run(["update", "latest"], env);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(workspace.readConfig(), {
    image: `${REPO}:v1.2.0@sha256:${NEW_DIGEST_HEX}`,
    schemaVersion: 1,
  });
});

test("host launcher update accepts split-line image formatting", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: `{\n    "schemaVersion": 1,\n    "image":\n        "${OLD_IMAGE}",\n    "coverage": ${JSON.stringify(CONFIG.coverage)}\n}`,
  });
  const env = {
    FAKE_GIT_TAGS: "6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a6a\trefs/tags/v1.2.0",
    FAKE_REPO_DIGEST: `${REPO}@sha256:${NEW_DIGEST_HEX}`,
  };

  // Act
  const result = workspace.run(["update", "latest"], env);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    workspace.readConfig().image,
    `${REPO}:v1.2.0@sha256:${NEW_DIGEST_HEX}`,
  );
  assert.deepEqual(workspace.readConfig().coverage, CONFIG.coverage);
});

test("host launcher update leaves the launcher untouched when pin staging fails", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { ...CONFIG, image: OLD_IMAGE },
  });
  const env = {
    FAKE_GIT_TAGS: "6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b6b\trefs/tags/v1.2.0",
    FAKE_REPO_DIGEST: `${REPO}@sha256:${NEW_DIGEST_HEX}`,
  };
  const launcherBefore = readFileSync(
    join(workspace.binDir, "mutation-harness"),
    "utf8",
  );
  const configDir = join(workspace.root, "tools", "mutation");
  chmodSync(configDir, 0o500);
  let result: ReturnType<typeof workspace.run>;
  try {
    // Act
    result = workspace.run(["update", "latest"], env);
  } finally {
    chmodSync(configDir, 0o755);
  }

  // Assert
  assert.notEqual(result.status, 0);
  assert.equal(workspace.readConfig().image, OLD_IMAGE);
  assert.equal(
    readFileSync(join(workspace.binDir, "mutation-harness"), "utf8"),
    launcherBefore,
  );
});

test("host launcher update accepts an explicit release tag", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { ...CONFIG, image: OLD_IMAGE },
  });
  const env = {
    FAKE_GIT_TAGS: "3333333333333333333333333333333333333333\trefs/tags/v1.3.0",
    FAKE_REPO_DIGEST: `${REPO}@sha256:${NEW_DIGEST_HEX}`,
  };

  // Act
  const result = workspace.run(["update", "v1.3.0"], env);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    workspace.readConfig().image,
    `${REPO}:v1.3.0@sha256:${NEW_DIGEST_HEX}`,
  );
  const pullCall = result.calls.find((call) => call.args[0] === "pull");
  assert.deepEqual(pullCall?.args, ["pull", `${REPO}:v1.3.0`]);
});

test("host launcher update pins an unpinned dotnet config on the dotnet image", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: {
      schemaVersion: 1,
      dotnet: [
        {
          name: "Core",
          testProjectDir: "tests/Example.Core.Tests",
          configPath: "tools/mutation/stryker-core.json",
        },
      ],
    },
  });
  const env = {
    FAKE_GIT_TAGS: "5555555555555555555555555555555555555555\trefs/tags/v1.2.0",
    FAKE_REPO_DIGEST: `${DOTNET_REPO}@sha256:${NEW_DIGEST_HEX}`,
  };

  // Act
  const result = workspace.run(["update", "latest"], env);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    workspace.readConfig().image,
    `${DOTNET_REPO}:v1.2.0@sha256:${NEW_DIGEST_HEX}`,
  );
  const pullCall = result.calls.find((call) => call.args[0] === "pull");
  assert.deepEqual(pullCall?.args, ["pull", `${DOTNET_REPO}:v1.2.0`]);
});

test("host launcher update pins an unpinned schema v3 config on the default setup image", (t) => {
  // Arrange
  const workspace = workspaceFor(t, { config: NODE_DEFAULT_DOTNET_TRIAL });
  const env = {
    FAKE_GIT_TAGS: "5656565656565656565656565656565656565656\trefs/tags/v1.2.0",
    FAKE_REPO_DIGEST: `${REPO}@sha256:${NEW_DIGEST_HEX}`,
  };

  // Act
  const result = workspace.run(["update", "latest"], env);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    workspace.readConfig().image,
    `${REPO}:v1.2.0@sha256:${NEW_DIGEST_HEX}`,
  );
  const pullCall = result.calls.find((call) => call.args[0] === "pull");
  assert.deepEqual(pullCall?.args, ["pull", `${REPO}:v1.2.0`]);
});

test("host launcher update pins an unpinned schema v3 dotnet default config on the dotnet image", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: DOTNET_DEFAULT_INHERITING_TRIAL,
  });
  const env = {
    FAKE_GIT_TAGS: "5757575757575757575757575757575757575757\trefs/tags/v1.2.0",
    FAKE_REPO_DIGEST: `${DOTNET_REPO}@sha256:${NEW_DIGEST_HEX}`,
  };

  // Act
  const result = workspace.run(["update", "latest"], env);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    workspace.readConfig().image,
    `${DOTNET_REPO}:v1.2.0@sha256:${NEW_DIGEST_HEX}`,
  );
  const pullCall = result.calls.find((call) => call.args[0] === "pull");
  assert.deepEqual(pullCall?.args, ["pull", `${DOTNET_REPO}:v1.2.0`]);
});

test("host launcher update rejects a non-string image pin before network", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { schemaVersion: 1, image: null },
  });
  const env = {
    FAKE_GIT_TAGS: "6666666666666666666666666666666666666666\trefs/tags/v1.2.0",
    FAKE_REPO_DIGEST: `${REPO}@sha256:${NEW_DIGEST_HEX}`,
  };

  // Act
  const result = workspace.run(["update", "latest"], env);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /image must be a non-empty string/u);
  assert.equal(workspace.readConfig().image, null);
  assert.equal(result.calls.length, 0);
});

test("host launcher update writes a valid pin into an empty config object", (t) => {
  // Arrange
  const workspace = workspaceFor(t, { config: {} });
  const env = {
    FAKE_GIT_TAGS: "6767676767676767676767676767676767676767\trefs/tags/v1.2.0",
    FAKE_REPO_DIGEST: `${REPO}@sha256:${NEW_DIGEST_HEX}`,
  };

  // Act
  const result = workspace.run(["update", "latest"], env);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    workspace.readConfig().image,
    `${REPO}:v1.2.0@sha256:${NEW_DIGEST_HEX}`,
  );
});

test("host launcher update leaves the config untouched when launcher install fails", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { ...CONFIG, image: OLD_IMAGE },
  });
  const env = {
    FAKE_GIT_TAGS: "6868686868686868686868686868686868686868\trefs/tags/v1.2.0",
    FAKE_REPO_DIGEST: `${REPO}@sha256:${NEW_DIGEST_HEX}`,
    FAKE_CURL_FAIL: "1",
  };

  // Act
  const result = workspace.run(["update", "latest"], env);

  // Assert
  assert.notEqual(result.status, 0);
  assert.equal(workspace.readConfig().image, OLD_IMAGE);
});

test("host launcher update latest ignores non-release and prerelease tags", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { ...CONFIG, image: OLD_IMAGE },
  });
  const env = {
    FAKE_GIT_TAGS:
      "aaa\trefs/tags/vnext\nbbb\trefs/tags/v2.0.0-rc1\nccc\trefs/tags/v1.2.0\nddd\trefs/tags/v1.10.0\neee\trefs/tags/v0.9.9",
    FAKE_REPO_DIGEST: `${REPO}@sha256:${NEW_DIGEST_HEX}`,
  };

  // Act
  const result = workspace.run(["update", "latest"], env);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    workspace.readConfig().image,
    `${REPO}:v1.10.0@sha256:${NEW_DIGEST_HEX}`,
  );
  const pullCall = result.calls.find((call) => call.args[0] === "pull");
  assert.deepEqual(pullCall?.args, ["pull", `${REPO}:v1.10.0`]);
});

test("host launcher update accepts an out-of-order numeric release tag list", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { ...CONFIG, image: OLD_IMAGE },
  });
  const env = {
    FAKE_GIT_TAGS:
      "aaa\trefs/tags/v1.2.0\nbbb\trefs/tags/v2.0.0\nccc\trefs/tags/v1.10.0",
    FAKE_REPO_DIGEST: `${REPO}@sha256:${NEW_DIGEST_HEX}`,
  };

  // Act
  const result = workspace.run(["update", "latest"], env);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    workspace.readConfig().image,
    `${REPO}:v2.0.0@sha256:${NEW_DIGEST_HEX}`,
  );
});

test("host launcher update keeps a single-component repository reference", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: {
      ...CONFIG,
      image: `myimage@sha256:${OLD_DIGEST_HEX}`,
    },
  });
  const env = {
    FAKE_GIT_TAGS: "6969696969696969696969696969696969696969\trefs/tags/v1.2.0",
    FAKE_REPO_DIGEST: `myimage@sha256:${NEW_DIGEST_HEX}`,
  };

  // Act
  const result = workspace.run(["update", "latest"], env);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    workspace.readConfig().image,
    `myimage:v1.2.0@sha256:${NEW_DIGEST_HEX}`,
  );
  const pullCall = result.calls.find((call) => call.args[0] === "pull");
  assert.deepEqual(pullCall?.args, ["pull", "myimage:v1.2.0"]);
});

test("host launcher audit rejects an image pin with a non-string value", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { schemaVersion: 1, image: 7 },
  });

  // Act
  const result = workspace.run(["audit"]);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /image must be a non-empty string/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher audit rejects a blank image pin", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { schemaVersion: 1, image: "   " },
  });

  // Act
  const result = workspace.run(["audit"]);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /image must be a non-empty string/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher audit rejects malformed config JSON", (t) => {
  // Arrange
  const workspace = workspaceFor(t, { config: "{not json" });

  // Act
  const result = workspace.run(["audit"]);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid mutation config JSON/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher audit rejects braced but malformed config JSON", (t) => {
  // Arrange
  const workspace = workspaceFor(t, { config: "{not json}" });

  // Act
  const result = workspace.run(["audit"]);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid mutation config JSON/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher audit rejects JSON with a trailing comma", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: '{"schemaVersion": 1,}',
  });

  // Act
  const result = workspace.run(["audit"]);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid mutation config JSON/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher audit rejects an image reference containing whitespace", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: {
      schemaVersion: 1,
      image: `ghcr.io/markstanden/mutation-harness node@sha256:${DIGEST_HEX}`,
    },
  });

  // Act
  const result = workspace.run(["audit"]);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /digest-pinned reference/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher audit rejects a missing config file", (t) => {
  // Arrange
  const workspace = workspaceFor(t);
  rmSync(workspace.configPath);

  // Act
  const result = workspace.run(["audit"]);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing mutation config/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher rejects a config path escaping the repository", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit", "--config", "../outside.json"]);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /must stay inside the repository/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher rejects an absolute config path outside the repository", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit", "--config", "/tmp/outside.json"]);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /must be inside the repository/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher without arguments prints usage and exits two", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run([]);

  // Assert
  assert.equal(result.status, 2);
  assert.match(result.stderr, /^usage: mutation-harness /u);
  assert.equal(result.calls.length, 0);
});

test("host launcher rejects a missing configured engine", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit"], {
    MUTATION_ENGINE: "nonexistent-engine",
  });

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /container engine not found/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher falls back to docker when podman is absent", (t) => {
  // Arrange
  const workspace = workspaceFor(t);
  rmSync(join(workspace.binDir, "podman"));
  symlinkSync(process.execPath, join(workspace.binDir, "node"));
  symlinkSync("/usr/bin/basename", join(workspace.binDir, "basename"));
  symlinkSync("/usr/bin/env", join(workspace.binDir, "env"));
  symlinkSync("/bin/bash", join(workspace.binDir, "bash"));

  // Act
  const result = workspace.run(["audit", "--foreground"], {
    PATH: workspace.binDir,
  });

  // Assert
  assert.equal(result.status, 0, result.stderr);
  const runArgs = runCall(result);
  assert.equal(runArgs.includes("--userns=keep-id"), false);
  assert.equal(runArgs.includes("--rm"), true);
});

test("host launcher update rejects an explicit tag missing from the remote", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["update", "v1.2.0"], {
    FAKE_GIT_TAGS: "",
  });

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no release tag v1\.2\.0/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher keeps userns mapping for an absolute podman engine path", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit", "--foreground"], {
    MUTATION_ENGINE: join(workspace.binDir, "podman"),
  });

  // Assert
  assert.equal(result.status, 0, result.stderr);
  const runArgs = runCall(result);
  assert.equal(runArgs.includes("--userns=keep-id"), true);
});

test("host launcher update rejects a non-release argument before podman", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["update", "banana"]);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid release tag/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher update fails when no release tag resolves", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["update", "latest"]);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /cannot resolve latest release tag/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher update fails when the image pull fails", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { ...CONFIG, image: OLD_IMAGE },
  });
  const env = {
    FAKE_GIT_TAGS: "7777777777777777777777777777777777777777\trefs/tags/v1.2.0",
    FAKE_PULL_STATUS: "1",
  };

  // Act
  const result = workspace.run(["update", "latest"], env);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no published image for/u);
  assert.equal(workspace.readConfig().image, OLD_IMAGE);
});

test("host launcher update fails when the pulled image has no digest", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { ...CONFIG, image: OLD_IMAGE },
  });
  const env = {
    FAKE_GIT_TAGS: "8888888888888888888888888888888888888888\trefs/tags/v1.2.0",
  };

  // Act
  const result = workspace.run(["update", "latest"], env);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /cannot resolve image digest/u);
  assert.equal(workspace.readConfig().image, OLD_IMAGE);
});

test("host launcher update rejects a malformed pulled digest", (t) => {
  // Arrange
  const workspace = workspaceFor(t, {
    config: { ...CONFIG, image: OLD_IMAGE },
  });
  const env = {
    FAKE_GIT_TAGS: "9999999999999999999999999999999999999999\trefs/tags/v1.2.0",
    FAKE_REPO_DIGEST: `${REPO}@sha256:abc`,
  };

  // Act
  const result = workspace.run(["update", "latest"], env);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid image digest/u);
  assert.equal(workspace.readConfig().image, OLD_IMAGE);
});

test("host launcher update refuses a missing consumer config", (t) => {
  // Arrange
  const workspace = workspaceFor(t);
  rmSync(workspace.configPath);

  // Act
  const result = workspace.run(["update", "latest"]);

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /run from a consumer repository/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher update refuses offline", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["update", "latest"], {
    MUTATION_OFFLINE: "1",
  });

  // Assert
  assert.equal(result.status, 1);
  assert.match(result.stderr, /update needs the network/u);
  assert.equal(result.calls.length, 0);
});

test("host launcher audit forwards --setup and force to the engine", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["audit", "--setup", "trial", "--force"]);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  const runArgs = runCall(result);
  assert.deepEqual(runArgs.slice(-6), [
    "audit",
    "--config",
    CONFIG_PATH,
    "--setup",
    "trial",
    "--force",
  ]);
});

test("host launcher dry forwards --setup=<name> to the engine", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["dry", "--setup=trial"]);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  const runArgs = runCall(result);
  assert.deepEqual(runArgs.slice(-5), [
    "dry",
    "--config",
    CONFIG_PATH,
    "--setup",
    "trial",
  ]);
});

test("host launcher summary forwards --setup to the engine", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["summary", "--setup=trial"]);

  // Assert
  assert.equal(result.status, 0, result.stderr);
  const runArgs = runCall(result);
  assert.deepEqual(runArgs.slice(-5), [
    "summary",
    "--config",
    CONFIG_PATH,
    "--setup",
    "trial",
  ]);
});

// Why not use property here: four fixed argument-shape rejection cases, not a generated input domain.
for (const args of [
  ["audit", "--setup"],
  ["audit", "--setup="],
  ["summary", "--setup"],
  ["summary", "--setup="],
]) {
  test(`host launcher ${args[0]} rejects ${args[1]} without a name`, (t) => {
    // Arrange
    const workspace = workspaceFor(t);

    // Act
    const result = workspace.run(args);

    // Assert
    assert.equal(result.status, 2);
    assert.match(result.stderr, /--setup requires a name/u);
    assert.equal(result.calls.length, 0);
  });
}
