// Tests for src/cli/run.mts: argument parsing, validation ordering and
// command wiring over fake adapters.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { EnvPort } from "../adapters/env.mts";
import type { FileSystemPort } from "../adapters/fs.mts";
import type { ProcessPort } from "../adapters/process.mts";
import type { SubprocessPort } from "../adapters/subprocess.mts";
import type {
  MutationCommandOptions,
  MutationCommandResult,
} from "../core/mutation-commands.mts";
import { cliUsage, runCli, type CliPorts } from "./run.mts";

const CONFIG_JSON = JSON.stringify({
  schemaVersion: 3,
  coverage: { command: "npm run test:coverage" },
  setups: {
    default: {
      stryker: {
        cwd: ".",
        runner: "tap",
        testGlobs: ["tests/**/*.test.ts"],
        mutate: ["src/**/*.ts"],
      },
    },
  },
});

const REPORT = JSON.stringify({
  files: {
    "src/core/a.mts": {
      mutants: [
        {
          mutatorName: "ConditionalExpression",
          replacement: "false",
          status: "Survived",
          location: { start: { line: 10, column: 5 } },
        },
      ],
    },
  },
});

interface Call {
  readonly command: string;
  readonly args: readonly string[];
  readonly options?: MutationCommandOptions;
}

function fakePorts({
  cwd = "/repo",
  files = {
    "/repo": "",
    "/repo/tools/mutation/mutation-harness.config.json": CONFIG_JSON,
    "/repo/tools/mutation/custom.json": CONFIG_JSON,
    "/repo/coverage/lcov.info": "SF:src/core/a.mts\nDA:10,1\nend_of_record\n",
    "/repo/.mutation-testing/report.json": REPORT,
    "/repo/.mutation-testing/lcov.info":
      "SF:src/core/a.mts\nDA:10,1\nend_of_record\n",
    "/repo/before.json": REPORT,
    "/repo/after.json": REPORT,
  } as Record<string, string>,
  env = { PATH: "/usr/bin" } as NodeJS.ProcessEnv,
  subprocess = {
    status: 0,
    stdout: "",
    stderr: "",
  } as MutationCommandResult,
  readThrows = false,
}: {
  cwd?: string;
  files?: Record<string, string>;
  env?: NodeJS.ProcessEnv;
  subprocess?: MutationCommandResult;
  readThrows?: boolean;
} = {}): {
  ports: CliPorts;
  stdout: string[];
  stderr: string[];
  calls: Call[];
  exits: number[];
  writes: Map<string, string>;
  mkdirs: string[];
  copies: [string, string][];
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const calls: Call[] = [];
  const exits: number[] = [];
  const writes = new Map<string, string>();
  const mkdirs: string[] = [];
  const copies: [string, string][] = [];
  const store = new Map(Object.entries(files));
  const fs: FileSystemPort = {
    exists: (path) => store.has(path),
    readFile: (path) => {
      if (readThrows) {
        throw new Error("disk error");
      }
      const value = store.get(path);
      if (value === undefined) {
        throw new Error(`unexpected read: ${path}`);
      }
      return value;
    },
    writeFile: (path, content) => {
      writes.set(path, content);
      store.set(path, content);
    },
    mkdir: (path) => mkdirs.push(path),
    copyFile: (from, to) => {
      copies.push([from, to]);
      store.set(to, store.get(from) ?? "");
    },
  };
  const environment: EnvPort = {
    get: (name) => env[name],
    snapshot: () => ({ ...env }),
  };
  const processPort: ProcessPort = {
    argv: () => ["node", "mutation-harness"],
    cwd: () => cwd,
    writeStdout: (chunk) => stdout.push(chunk),
    writeStderr: (chunk) => stderr.push(chunk),
    setExitCode: (code) => exits.push(code),
  };
  const subprocessPort: SubprocessPort = {
    run: (command, args, options) => {
      calls.push({
        command,
        args,
        ...(options === undefined ? {} : { options }),
      });
      return subprocess;
    },
  };
  return {
    ports: {
      fs,
      env: environment,
      process: processPort,
      subprocess: subprocessPort,
    },
    stdout,
    stderr,
    calls,
    exits,
    writes,
    mkdirs,
    copies,
  };
}

test("runCli without arguments reports missing command and usage", () => {
  // Arrange
  const fake = fakePorts();

  // Act
  const status = runCli([], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.match(
    fake.stderr.join(""),
    /^missing command\nusage: mutation-harness/u,
  );
});

for (const arg of ["--help", "-h"]) {
  test(`runCli ${arg} prints usage`, () => {
    // Arrange
    const fake = fakePorts();

    // Act
    const status = runCli([arg], fake.ports);

    // Assert
    assert.equal(status, 0);
    assert.equal(fake.stdout.join(""), cliUsage());
  });
}

test("runCli unknown command reports an error and usage", () => {
  // Arrange
  const fake = fakePorts();

  // Act
  const status = runCli(["frobnicate"], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.match(
    fake.stderr.join(""),
    /^unknown command: frobnicate\nusage: mutation-harness/u,
  );
});

test("runCli subcommand help prints usage without reading config", () => {
  // Arrange
  const fake = fakePorts({ files: {} });

  // Act
  const status = runCli(["audit", "--help"], fake.ports);

  // Assert
  assert.equal(status, 0);
  assert.equal(fake.stdout.join(""), cliUsage());
});

test("runCli validate-config accepts the default config path", () => {
  // Arrange
  const fake = fakePorts();

  // Act
  const status = runCli(["validate-config"], fake.ports);

  // Assert
  assert.equal(status, 0);
  assert.equal(fake.stdout.join(""), '{"status":"ok"}\n');
});

test("runCli validate-config accepts a relative --config path", () => {
  // Arrange
  const fake = fakePorts();

  // Act
  const status = runCli(
    ["validate-config", "--config", "tools/mutation/custom.json"],
    fake.ports,
  );

  // Assert
  assert.equal(status, 0);
  assert.equal(fake.stdout.join(""), '{"status":"ok"}\n');
});

test("runCli validate-config accepts --config=<absolute path>", () => {
  // Arrange
  const fake = fakePorts();

  // Act
  const status = runCli(
    ["validate-config", "--config=/repo/tools/mutation/custom.json"],
    fake.ports,
  );

  // Assert
  assert.equal(status, 0);
  assert.equal(fake.stdout.join(""), '{"status":"ok"}\n');
});

test("runCli rejects --config without a path", () => {
  // Arrange
  const fake = fakePorts();

  // Act
  const status = runCli(["validate-config", "--config"], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.equal(fake.stderr.join(""), "--config requires a path\n");
});

test("runCli rejects --config= without a path", () => {
  // Arrange
  const fake = fakePorts();

  // Act
  const status = runCli(["validate-config", "--config="], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.equal(fake.stderr.join(""), "--config requires a path\n");
});

test("runCli rejects an unknown argument", () => {
  // Arrange
  const fake = fakePorts();

  // Act
  const status = runCli(["validate-config", "--wat"], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.equal(fake.stderr.join(""), "unknown argument: --wat\n");
});

test("runCli rejects a missing config file", () => {
  // Arrange
  const fake = fakePorts({ files: {} });

  // Act
  const status = runCli(["validate-config"], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.equal(
    fake.stderr.join(""),
    "Missing mutation config /repo/tools/mutation/mutation-harness.config.json\n",
  );
});

test("runCli reports a config read error", () => {
  // Arrange
  const fake = fakePorts({ readThrows: true });

  // Act
  const status = runCli(["validate-config"], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.match(
    fake.stderr.join(""),
    /^Failed to read mutation config .*disk error\n$/u,
  );
});

test("runCli rejects malformed config JSON", () => {
  // Arrange
  const fake = fakePorts({
    files: {
      "/repo/tools/mutation/mutation-harness.config.json": "{not json",
    },
  });

  // Act
  const status = runCli(["validate-config"], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.match(fake.stderr.join(""), /^invalid mutation config JSON: /u);
});

test("runCli rejects an invalid config schema before audit effects", () => {
  // Arrange
  const fake = fakePorts({
    files: {
      "/repo/tools/mutation/mutation-harness.config.json": JSON.stringify({
        schemaVersion: 1,
      }),
    },
  });

  // Act
  const status = runCli(["audit"], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.equal(fake.calls.length, 0);
  assert.equal(
    fake.stderr.join(""),
    "unsupported mutation config schemaVersion: 1 (expected 3)\n",
  );
});

test("runCli validate-config reports a missing repo reference", () => {
  // Arrange
  const fake = fakePorts({
    files: {
      "/repo": "",
      "/repo/tools/mutation/mutation-harness.config.json": JSON.stringify({
        schemaVersion: 3,
        setups: {
          default: {
            stryker: {
              cwd: "missing",
              runner: "tap",
              testGlobs: ["tests/**/*.test.ts"],
              mutate: ["src/**/*.ts"],
            },
          },
        },
      }),
    },
  });

  // Act
  const status = runCli(["validate-config"], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.equal(fake.stderr.join(""), "missing stryker.cwd path missing\n");
});

test("runCli validate-config reports mismatched .defined.json coverage", () => {
  // Arrange
  const fake = fakePorts({
    files: {
      "/repo": "",
      "/repo/tools/mutation/mutation-harness.config.json": CONFIG_JSON,
      "/repo/.defined.json": JSON.stringify({
        coverage: { node: { command: "npm test" } },
      }),
    },
  });

  // Act
  const status = runCli(["validate-config"], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.equal(
    fake.stderr.join(""),
    "coverage.command must match .defined.json coverage.node.command\n",
  );
});

test("runCli audit wires config, concurrency env and force flag into the audit", () => {
  // Arrange
  const fake = fakePorts({
    env: { PATH: "/usr/bin", MUTATION_CONCURRENCY: "8" },
  });

  // Act
  const status = runCli(["audit", "--force"], fake.ports);

  // Assert
  assert.equal(status, 0);
  assert.deepEqual(
    fake.calls.map((call) => call.command),
    ["/bin/sh", "/usr/bin/git", "/bin/bash"],
  );
  const bash = fake.calls[2];
  assert.match(String(bash?.args[3]), /'--force'/u);
  assert.equal(bash?.options?.env?.MUTATION_CONCURRENCY, "8");
});

test("runCli audit accepts the short force flag", () => {
  // Arrange
  const fake = fakePorts();

  // Act
  const status = runCli(["audit", "-f"], fake.ports);

  // Assert
  assert.equal(status, 0);
  assert.match(String(fake.calls[2]?.args[3]), /'--force'/u);
});

test("runCli audit returns invalid concurrency as exit two", () => {
  // Arrange
  const fake = fakePorts({
    env: { PATH: "/usr/bin", MUTATION_CONCURRENCY: "0" },
  });

  // Act
  const status = runCli(["audit"], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.equal(fake.calls.length, 0);
  assert.match(fake.stderr.join(""), /got: 0\n$/u);
});

test("runCli dry runs only the generated dry command", () => {
  // Arrange
  const fake = fakePorts();

  // Act
  const status = runCli(["dry"], fake.ports);

  // Assert
  assert.equal(status, 0);
  assert.deepEqual(
    fake.calls.map((call) => call.command),
    ["/usr/bin/git", "/bin/sh"],
  );
  const dry = fake.calls[1];
  assert.match(String(dry?.args[1]), /'--dryRunOnly'$/u);
});

test("runCli summary writes summary files through injected fs", () => {
  // Arrange
  const fake = fakePorts();

  // Act
  const status = runCli(["summary"], fake.ports);

  // Assert
  assert.equal(status, 0);
  assert.equal(
    fake.writes.has("/repo/.mutation-testing/summary/module-summary.md"),
    true,
  );
  assert.equal(
    fake.writes.has("/repo/.mutation-testing/summary/survivors.csv"),
    true,
  );
});

test("runCli baseline writes BASELINE.md through injected fs", () => {
  // Arrange
  const fake = fakePorts();

  // Act
  const status = runCli(["baseline"], fake.ports);

  // Assert
  assert.equal(status, 0);
  assert.equal(fake.writes.has("/repo/tools/mutation/BASELINE.md"), true);
  assert.match(
    fake.stdout.join(""),
    /wrote \/repo\/tools\/mutation\/BASELINE\.md\n/u,
  );
});

test("runCli compare writes compare.md and logs totals", () => {
  // Arrange
  const fake = fakePorts();

  // Act
  const status = runCli(
    ["compare", "/repo/before.json", "/repo/after.json", "out"],
    fake.ports,
  );

  // Assert
  assert.equal(status, 0);
  assert.deepEqual(fake.mkdirs, ["out"]);
  assert.equal(fake.writes.has("out/compare.md"), true);
  assert.match(fake.stdout.join(""), /^added=0 removed=0/u);
});

test("runCli compare reports usage errors through stderr", () => {
  // Arrange
  const fake = fakePorts();

  // Act
  const status = runCli(["compare"], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.match(fake.stderr.join(""), /^usage: compare /u);
});

test("runCli summary failure reports through stderr", () => {
  // Arrange
  const fake = fakePorts({
    files: {
      "/repo/tools/mutation/mutation-harness.config.json": CONFIG_JSON,
      "/repo/coverage/lcov.info": "SF:src/core/a.mts\nDA:10,1\nend_of_record\n",
    },
  });

  // Act
  const status = runCli(["summary"], fake.ports);

  // Assert
  assert.equal(status, 1);
  assert.match(fake.stderr.join(""), /Missing mutation report/u);
});

test("runCli command failures propagate their status", () => {
  // Arrange
  const fake = fakePorts({
    subprocess: { status: 5, stdout: "", stderr: "failed\n" },
  });

  // Act
  const status = runCli(["audit"], fake.ports);

  // Assert
  assert.equal(status, 5);
  assert.match(fake.stderr.join(""), /coverage command failed \(status 5\)/u);
});

test("runCli compare --help prints usage without reading inputs", () => {
  // Arrange
  const fake = fakePorts({ files: {} });

  // Act
  const status = runCli(["compare", "--help"], fake.ports);

  // Assert
  assert.equal(status, 0);
  assert.equal(fake.stdout.join(""), cliUsage());
  assert.equal(fake.stderr.length, 0);
});

test("runCli compare rejects extra positional arguments", () => {
  // Arrange
  const fake = fakePorts();

  // Act
  const status = runCli(
    ["compare", "/repo/before.json", "/repo/after.json", "out", "stray"],
    fake.ports,
  );

  // Assert
  assert.equal(status, 2);
  assert.match(fake.stderr.join(""), /^usage: compare /u);
});

const MULTI_CONFIG_JSON = JSON.stringify({
  schemaVersion: 3,
  coverage: { command: "npm run test:coverage" },
  setups: {
    default: {
      stryker: {
        cwd: ".",
        runner: "tap",
        testGlobs: ["tests/**/*.test.ts"],
        mutate: ["src/**/*.ts"],
      },
    },
    trial: {
      extends: "default",
      stryker: { timeoutFactor: 0 },
    },
  },
});

test("runCli audit --setup trial runs the selected setup in its own artefact dir", () => {
  // Arrange
  const fake = fakePorts({
    files: {
      "/repo": "",
      "/repo/tools/mutation/mutation-harness.config.json": MULTI_CONFIG_JSON,
      "/repo/coverage/lcov.info": "SF:src/core/a.mts\nDA:10,1\nend_of_record\n",
      "/repo/.mutation-testing/trial/report.json": REPORT,
    },
  });

  // Act
  const status = runCli(["audit", "--setup", "trial"], fake.ports);

  // Assert
  assert.equal(status, 0);
  assert.equal(
    fake.writes.has("/repo/.mutation-testing/trial/stryker.config.mjs"),
    true,
  );
  assert.equal(
    fake.writes.has("/repo/.mutation-testing/trial/BASELINE.md"),
    true,
  );
  assert.equal(fake.writes.has("/repo/tools/mutation/BASELINE.md"), false);
});

test("runCli validate-config rejects a bad named setup reference with setup prefix", () => {
  // Arrange
  const config = JSON.parse(MULTI_CONFIG_JSON) as {
    setups: { trial: { stryker: { cwd: string } } };
  };
  config.setups.trial.stryker.cwd = "missing";
  const fake = fakePorts({
    files: {
      "/repo": "",
      "/repo/tools/mutation/mutation-harness.config.json":
        JSON.stringify(config),
    },
  });

  // Act
  const status = runCli(["validate-config"], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.equal(
    fake.stderr.join(""),
    "setup trial: missing stryker.cwd path missing\n",
  );
});

test("runCli rejects an unknown --setup name", () => {
  // Arrange
  const fake = fakePorts({
    files: {
      "/repo": "",
      "/repo/tools/mutation/mutation-harness.config.json": MULTI_CONFIG_JSON,
    },
  });

  // Act
  const status = runCli(["summary", "--setup", "missing"], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.equal(fake.stderr.join(""), "unknown mutation setup: missing\n");
});

for (const args of [["--setup"], ["--setup="]]) {
  test(`runCli rejects ${args[0]} without a name`, () => {
    // Arrange
    const fake = fakePorts();

    // Act
    const status = runCli(["validate-config", ...args], fake.ports);

    // Assert
    assert.equal(status, 2);
    assert.equal(fake.stderr.join(""), "--setup requires a name\n");
  });
}

test("runCli validate-config --setup default reports the setup reference error", () => {
  // Arrange
  const fake = fakePorts({
    files: {
      "/repo": "",
      "/repo/tools/mutation/mutation-harness.config.json": JSON.stringify({
        schemaVersion: 3,
        setups: {
          default: {
            stryker: {
              cwd: "missing",
              runner: "tap",
              testGlobs: ["tests/**/*.test.ts"],
              mutate: ["src/**/*.ts"],
            },
          },
        },
      }),
    },
  });

  // Act
  const status = runCli(["validate-config", "--setup", "default"], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.equal(fake.stderr.join(""), "missing stryker.cwd path missing\n");
});

test("runCli validate-config --setup trial prefixes the named setup reference error", () => {
  // Arrange
  const config = JSON.parse(MULTI_CONFIG_JSON) as {
    setups: { trial: { stryker: { cwd: string } } };
  };
  config.setups.trial.stryker.cwd = "missing";
  const fake = fakePorts({
    files: {
      "/repo": "",
      "/repo/tools/mutation/mutation-harness.config.json":
        JSON.stringify(config),
    },
  });

  // Act
  const status = runCli(["validate-config", "--setup=trial"], fake.ports);

  // Assert
  assert.equal(status, 2);
  assert.equal(
    fake.stderr.join(""),
    "setup trial: missing stryker.cwd path missing\n",
  );
});
