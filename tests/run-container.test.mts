// Tests for templates/run-container.sh: launcher argument parsing, concurrency
// caps, container lifecycle, temp directory creation and entrypoint contract,
// using a fake podman on a controlled PATH.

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
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const TEMPLATE = new URL("../templates/run-container.sh", import.meta.url);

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
        if [ "\${FAKE_IMAGE_MISSING:-0}" = "1" ]; then exit 1; fi
        exit 0
        ;;
    container)
        if [ "\${FAKE_CONTAINER_EXISTS:-0}" = "1" ]; then exit 0; fi
        exit 1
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
    run)
        exit "\${FAKE_RUN_STATUS:-0}"
        ;;
esac
exit 0
`;

interface Workspace {
  readonly root: string;
  readonly hostTmp: string;
  readonly logPath: string;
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
}

// Why use real filesystem and subprocess here: the launcher script is bash; a temp consumer layout and fake podman on a controlled PATH exercise its real argv and lifecycle contract.
function makeWorkspace(): Workspace {
  const rawRoot = mkdtempSync(join(tmpdir(), "mutation-harness-launcher-"));
  const root = realpathSync(rawRoot);
  const toolDir = join(root, "tools", "mutation");
  mkdirSync(toolDir, { recursive: true });
  const scriptPath = join(toolDir, "run-container.sh");
  copyFileSync(TEMPLATE, scriptPath);
  chmodSync(scriptPath, 0o755);
  const binDir = join(root, "bin");
  mkdirSync(binDir);
  const fakePodman = join(binDir, "podman");
  writeFileSync(fakePodman, FAKE_PODMAN, { mode: 0o755 });
  const hostTmp = join(root, "host-tmp");
  const logPath = join(root, "podman.log");
  const env: NodeJS.ProcessEnv = {
    PATH: `${binDir}:/usr/bin:/bin`,
    HOME: join(root, "home"),
    MUTATION_AUDIT_HOST_TMP: hostTmp,
    FAKE_PODMAN_LOG: logPath,
  };
  return {
    root,
    hostTmp,
    logPath,
    env,
    run(args = [], extraEnv = {}) {
      const result = spawnSync("/bin/bash", [scriptPath, ...args], {
        cwd: root,
        env: { ...env, ...extraEnv },
        encoding: "utf8",
      });
      const calls = existsSync(logPath)
        ? parseCalls(readFileSync(logPath, "utf8"))
        : [];
      return {
        status: result.status ?? 1,
        stdout: result.stdout,
        stderr: result.stderr,
        calls,
      };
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

function workspaceFor(t: { after(fn: () => void): void }): Workspace {
  const workspace = makeWorkspace();
  t.after(() => rmSync(workspace.root, { recursive: true, force: true }));
  return workspace;
}

function argAfter(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
}

test("run-container --help prints usage without calling podman", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["--help"]);

  // Assert
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^usage: tools\/mutation\/run-container\.sh/u);
  assert.equal(result.calls.length, 0);
});

test("run-container -h prints usage without calling podman", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["-h"]);

  // Assert
  assert.equal(result.status, 0);
  assert.match(result.stdout, /MUTATION_CONCURRENCY/u);
  assert.equal(result.calls.length, 0);
});

test("run-container rejects an unknown argument before podman", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["--wat"]);

  // Assert
  assert.equal(result.status, 2);
  assert.match(result.stderr, /^unknown argument: --wat/u);
  assert.equal(result.calls.length, 0);
});

// Why not use property here: fixed invalid concurrency strings pin the bash regex boundary, not a generated numeric law.
for (const invalid of ["-1", "0", "abc", "08", " 4", "4 "]) {
  test(`run-container rejects invalid concurrency ${JSON.stringify(invalid)} before podman`, (t) => {
    // Arrange
    const workspace = workspaceFor(t);

    // Act
    const result = workspace.run([], { MUTATION_CONCURRENCY: invalid });

    // Assert
    assert.equal(result.status, 2);
    assert.match(
      result.stderr,
      /^MUTATION_CONCURRENCY must be a positive integer; got: /u,
    );
    assert.equal(result.calls.length, 0);
  });
}

test("run-container unset concurrency defaults to four workers and matching caps", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run();

  // Assert
  assert.equal(result.status, 0);
  assert.equal(result.calls.length, 3);
  const runArgs =
    result.calls.find((call) => call.args[0] === "run")?.args ?? [];
  assert.equal(runArgs[0], "run");
  assert.equal(runArgs.includes("-d"), true);
  assert.equal(runArgs.includes("--rm"), false);
  assert.equal(runArgs.includes("--cpus=4"), true);
  assert.equal(runArgs.includes("--memory=4g"), true);
  assert.equal(runArgs.includes("--memory-swap=4g"), true);
  assert.equal(runArgs.includes("--pids-limit=512"), true);
  assert.equal(runArgs.includes("MUTATION_CONCURRENCY=4"), true);
  assert.equal(runArgs.includes(`${workspace.root}:/work:rw`), true);
  assert.equal(runArgs.includes(`${workspace.hostTmp}:/mutation-tmp:rw`), true);
  assert.equal(runArgs.includes("TMPDIR=/mutation-tmp"), true);
  assert.equal(runArgs.includes("HOME=/tmp"), true);
  assert.equal(runArgs.includes("--init"), true);
  assert.equal(runArgs.includes("--userns=keep-id"), true);
  assert.match(argAfter(runArgs, "--user") ?? "", /^\d+:\d+$/u);
  assert.equal(argAfter(runArgs, "--name"), "mutation-audit");
  assert.equal(
    runArgs.at(-4),
    "ghcr.io/markstanden/mutation-harness-node@sha256:<digest>",
  );
  assert.deepEqual(runArgs.slice(-3), [
    "audit",
    "--config",
    "tools/mutation/mutation.config.json",
  ]);
  assert.equal(existsSync(workspace.hostTmp), true);
  assert.match(result.stdout, /started mutation-audit; follow logs:/u);
  assert.match(
    result.stdout,
    /stop gracefully: podman stop -t 120 mutation-audit/u,
  );
});

test("run-container concurrency sixteen sets caps and forwards the setting", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run([], { MUTATION_CONCURRENCY: "16" });

  // Assert
  assert.equal(result.status, 0);
  const runArgs =
    result.calls.find((call) => call.args[0] === "run")?.args ?? [];
  assert.equal(runArgs.includes("--cpus=16"), true);
  assert.equal(runArgs.includes("--memory=16g"), true);
  assert.equal(runArgs.includes("--memory-swap=16g"), true);
  assert.equal(runArgs.includes("--pids-limit=2048"), true);
  assert.equal(runArgs.includes("MUTATION_CONCURRENCY=16"), true);
});

test("run-container --foreground attaches without -d and forwards --force after audit", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["--foreground", "--force"]);

  // Assert
  assert.equal(result.status, 0);
  const runArgs =
    result.calls.find((call) => call.args[0] === "run")?.args ?? [];
  assert.equal(runArgs[0], "run");
  assert.equal(runArgs.includes("--rm"), true);
  assert.equal(runArgs.includes("-d"), false);
  assert.deepEqual(runArgs.slice(-4), [
    "audit",
    "--config",
    "tools/mutation/mutation.config.json",
    "--force",
  ]);
  assert.equal(result.stdout, "");
});

test("run-container -f is foreground and --dry invokes only the dry command", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["-f", "--dry", "--force"]);

  // Assert
  assert.equal(result.status, 0);
  const runArgs =
    result.calls.find((call) => call.args[0] === "run")?.args ?? [];
  assert.equal(runArgs.includes("--rm"), true);
  assert.deepEqual(runArgs.slice(-3), [
    "dry",
    "--config",
    "tools/mutation/mutation.config.json",
  ]);
  assert.equal(runArgs.includes("--force"), false);
});

test("run-container refuses when the named container is already running", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run([], {
    FAKE_CONTAINER_EXISTS: "1",
    FAKE_RUNNING: "true",
  });

  // Assert
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    "mutation container mutation-audit is already running\n",
  );
  assert.equal(
    result.calls.some((call) => call.args[0] === "run"),
    false,
  );
});

test("run-container removes a stale stopped container before running", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run([], {
    FAKE_CONTAINER_EXISTS: "1",
    FAKE_RUNNING: "false",
  });

  // Assert
  assert.equal(result.status, 0);
  assert.deepEqual(
    result.calls.map((call) => call.args.slice(0, 2)),
    [
      ["image", "exists"],
      ["container", "exists"],
      ["inspect", "--format"],
      ["rm", "mutation-audit"],
      ["run", "-d"],
    ],
  );
});

test("run-container fails when inspecting the existing container fails", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run([], {
    FAKE_CONTAINER_EXISTS: "1",
    FAKE_INSPECT_FAIL: "1",
  });

  // Assert
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    "failed to inspect mutation container mutation-audit\n",
  );
  assert.equal(
    result.calls.some((call) => call.args[0] === "run"),
    false,
  );
});

test("run-container fails when removing a stale container fails", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run([], {
    FAKE_CONTAINER_EXISTS: "1",
    FAKE_RUNNING: "false",
    FAKE_RM_FAIL: "1",
  });

  // Assert
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    "failed to remove stale mutation container mutation-audit\n",
  );
  assert.equal(
    result.calls.some((call) => call.args[0] === "run"),
    false,
  );
});

test("run-container fails when the image is missing with a pull hint", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run([], { FAKE_IMAGE_MISSING: "1" });

  // Assert
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /^missing image ghcr\.io\/markstanden\/mutation-harness-node@sha256:<digest>; pull it with: podman pull /u,
  );
  assert.equal(result.calls.length, 1);
});

test("run-container honours image, container and host temp overrides", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  const customTmp = `${workspace.root}/custom-tmp`;

  // Act
  const result = workspace.run([], {
    MUTATION_IMAGE: "example.local/mutation:test",
    MUTATION_CONTAINER: "custom-audit",
    MUTATION_AUDIT_HOST_TMP: customTmp,
  });

  // Assert
  assert.equal(result.status, 0);
  const runArgs =
    result.calls.find((call) => call.args[0] === "run")?.args ?? [];
  assert.equal(argAfter(runArgs, "--name"), "custom-audit");
  assert.equal(runArgs.includes("example.local/mutation:test"), true);
  assert.equal(runArgs.includes(`${customTmp}:/mutation-tmp:rw`), true);
  assert.equal(existsSync(customTmp), true);
  assert.match(result.stdout, /started custom-audit; follow logs:/u);
});

test("run-container foreground propagates the podman run status", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run(["--foreground"], {
    FAKE_RUN_STATUS: "7",
  });

  // Assert
  assert.equal(result.status, 7);
});

test("run-container detached propagates the podman run status", (t) => {
  // Arrange
  const workspace = workspaceFor(t);

  // Act
  const result = workspace.run([], { FAKE_RUN_STATUS: "6" });

  // Assert
  assert.equal(result.status, 6);
  assert.equal(result.stdout, "");
});
