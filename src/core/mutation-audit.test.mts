// Tests for src/core/mutation-audit.mts: concurrency validation, step order,
// fixed shell paths, fail-fast propagation and dry-run wiring.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  mutationAuditUsage,
  runMutationAuditCli,
  runMutationDryCli,
  type MutationAuditEnvironment,
} from "./mutation-audit.mts";
import type {
  MutationCommandOptions,
  MutationCommandResult,
} from "./mutation-commands.mts";
import type { MutationConfig } from "./mutation-config.mts";

interface RecordedCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly options?: MutationCommandOptions;
}

const SCRIPT_REPORT = JSON.stringify({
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

const DOTNET_REPORT = JSON.stringify({
  files: {
    "src/Core/Greeter.cs": {
      mutants: [
        {
          mutatorName: "StringLiteral",
          replacement: '""',
          status: "Killed",
          location: { start: { line: 1, column: 1 } },
        },
      ],
    },
  },
});

const MIXED_CONFIG: MutationConfig = {
  schemaVersion: 3,
  setup: "default",
  coverage: { command: "npm run test:coverage" },
  stryker: {
    cwd: ".",
    runner: "tap",
    testGlobs: ["tests/**/*.test.ts"],
    mutate: ["src/**/*.ts"],
  },
  dotnet: [
    {
      name: "Core",
      testProjectDir: "tests/Core.Tests",
      strykerConfig: {
        "stryker-config": {
          project: "Core.csproj",
          "mutation-level": "Standard",
        },
      },
    },
  ],
};

function baseFiles(config: MutationConfig = MIXED_CONFIG): Map<string, string> {
  const artefactDir =
    config.setup === "default"
      ? ".mutation-testing"
      : `.mutation-testing/${config.setup}`;
  const files = new Map<string, string>([
    ["coverage/lcov.info", "SF:src/core/a.mts\nDA:10,1\nend_of_record\n"],
    [`${artefactDir}/lcov.info`, "SF:src/core/a.mts\nDA:10,1\nend_of_record\n"],
    [`${artefactDir}/run.log`, "net 12 ms"],
  ]);
  if (config.stryker !== undefined) {
    files.set(`${artefactDir}/report.json`, SCRIPT_REPORT);
  }
  for (const target of config.dotnet ?? []) {
    files.set(
      `${artefactDir}/${target.name.toLowerCase()}/reports/mutation-report.json`,
      DOTNET_REPORT,
    );
  }
  return files;
}

function fakeEnvironment({
  args = [] as readonly string[],
  config = MIXED_CONFIG,
  concurrency = undefined as string | undefined,
  files = undefined as Map<string, string> | undefined,
  fail = undefined as
    | ((
        command: string,
        args: readonly string[],
      ) => MutationCommandResult | undefined)
    | undefined,
}: {
  args?: readonly string[];
  config?: MutationConfig;
  concurrency?: string | undefined;
  files?: Map<string, string>;
  fail?: (
    command: string,
    args: readonly string[],
  ) => MutationCommandResult | undefined;
} = {}): {
  environment: MutationAuditEnvironment;
  calls: RecordedCall[];
  stdout: string[];
  stderr: string[];
  mkdirs: string[];
  writes: Map<string, string>;
  copies: [string, string][];
  reads: string[];
} {
  const calls: RecordedCall[] = [];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const mkdirs: string[] = [];
  const writes = new Map<string, string>();
  const copies: [string, string][] = [];
  const reads: string[] = [];
  const store = files ?? baseFiles(config);
  const relative = (path: string) =>
    path.startsWith("/repo/") ? path.slice("/repo/".length) : path;
  const env: NodeJS.ProcessEnv = { PATH: "/usr/bin" };
  if (concurrency !== undefined) {
    env.MUTATION_CONCURRENCY = concurrency;
  }
  return {
    calls,
    stdout,
    stderr,
    mkdirs,
    writes,
    copies,
    reads,
    environment: {
      root: "/repo",
      config,
      args,
      env,
      runner: (command, commandArgs, options) => {
        calls.push({ command, args: commandArgs, options });
        return (
          fail?.(command, commandArgs) ?? {
            status: 0,
            stdout: "",
            stderr: "",
          }
        );
      },
      mkdir: (path) => mkdirs.push(path),
      exists: (path) => store.has(relative(path)),
      readFile: (path) => {
        reads.push(path);
        const value = store.get(relative(path));
        if (value === undefined) {
          throw new Error(`unexpected read: ${path}`);
        }
        return value;
      },
      writeFile: (path, content) => writes.set(path, content),
      copyFile: (from, to) => {
        copies.push([from, to]);
        store.set(relative(to), store.get(relative(from)) ?? "");
      },
      stdout: { write: (chunk) => stdout.push(chunk) },
      stderr: { write: (chunk) => stderr.push(chunk) },
    },
  };
}

test("mutationAuditUsage lists --setup for audit", () => {
  // Act & Assert
  assert.match(
    mutationAuditUsage(),
    /mutation-harness audit \[--force\] \[--config <path>\] \[--setup <name>\]/u,
  );
});

test("mutationAuditUsage lists --setup for dry", () => {
  // Act & Assert
  assert.match(
    mutationAuditUsage(),
    /mutation-harness dry \[--config <path>\] \[--setup <name>\]/u,
  );
});

for (const arg of ["--help", "-h"]) {
  test(`runMutationAuditCli ${arg} prints usage without effects`, () => {
    // Arrange
    const fake = fakeEnvironment({
      args: [arg],
      config: { schemaVersion: 3, setup: "default" },
    });

    // Act
    const status = runMutationAuditCli(fake.environment);

    // Assert
    assert.equal(status, 0);
    assert.equal(fake.calls.length, 0);
    assert.equal(fake.mkdirs.length, 0);
    assert.equal(fake.stdout.join(""), mutationAuditUsage());
  });
}

test("runMutationAuditCli unknown argument returns two without effects", () => {
  // Arrange
  const fake = fakeEnvironment({
    args: ["--wat"],
    config: { schemaVersion: 3, setup: "default" },
  });

  // Act
  const status = runMutationAuditCli(fake.environment);

  // Assert
  assert.equal(status, 2);
  assert.equal(fake.calls.length, 0);
  assert.equal(fake.mkdirs.length, 0);
  assert.match(fake.stderr.join(""), /^unknown argument: --wat\n/u);
});

test("runMutationAuditCli invalid concurrency returns two before mkdir or commands", () => {
  // Arrange
  const fake = fakeEnvironment({ concurrency: "-1" });

  // Act
  const status = runMutationAuditCli(fake.environment);

  // Assert
  assert.equal(status, 2);
  assert.equal(fake.calls.length, 0);
  assert.equal(fake.mkdirs.length, 0);
  assert.match(
    fake.stderr.join(""),
    /^MUTATION_CONCURRENCY must be a positive integer; got: -1\n$/u,
  );
});

test("runMutationAuditCli mixed audit runs every step in order and writes reports", () => {
  // Arrange
  const fake = fakeEnvironment();

  // Act
  const status = runMutationAuditCli(fake.environment);

  // Assert
  assert.equal(status, 0);
  assert.deepEqual(fake.mkdirs, [
    "/repo/.mutation-testing",
    "/repo/.mutation-testing",
    "/repo/.mutation-testing/summary",
    "/repo/tools/mutation",
  ]);
  assert.deepEqual(
    fake.calls.map((call) => ({
      command: call.command,
      args: call.args,
      cwd: call.options?.cwd,
      env: call.options?.env,
      stream: call.options?.stream,
    })),
    [
      {
        command: "/bin/sh",
        args: ["-c", "npm run test:coverage"],
        cwd: "/repo",
        env: { PATH: "/usr/bin", MUTATION_CONCURRENCY: "4" },
        stream: true,
      },
      {
        command: "dotnet",
        args: ["tool", "restore"],
        cwd: "/repo",
        env: { PATH: "/usr/bin", MUTATION_CONCURRENCY: "4" },
        stream: true,
      },
      {
        command: "dotnet",
        args: [
          "stryker",
          "--config-file",
          "/repo/.mutation-testing/stryker-core.json",
          "--output",
          "/repo/.mutation-testing/core",
          "--concurrency",
          "4",
        ],
        cwd: "/repo/tests/Core.Tests",
        env: { PATH: "/usr/bin", MUTATION_CONCURRENCY: "4" },
        stream: true,
      },
      {
        command: "/usr/bin/git",
        args: ["ls-files", "-co", "--exclude-standard", "tests/**/*.test.ts"],
        cwd: "/repo",
        env: { PATH: "/usr/bin" },
        stream: false,
      },
      {
        command: "/bin/bash",
        args: [
          "-o",
          "pipefail",
          "-c",
          "node '/opt/mutation-harness/stryker/node_modules/@stryker-mutator/core/bin/stryker.js' run '/repo/.mutation-testing/stryker.config.mjs' 2>&1 | tee '/repo/.mutation-testing/run.log'",
        ],
        cwd: "/repo",
        env: { PATH: "/usr/bin", MUTATION_CONCURRENCY: "4" },
        stream: true,
      },
    ],
  );
  assert.deepEqual(fake.copies, [
    ["/repo/coverage/lcov.info", "/repo/.mutation-testing/lcov.info"],
  ]);
  assert.equal(
    fake.writes.get("/repo/.mutation-testing/stryker-core.json"),
    '{\n  "stryker-config": {\n    "project": "Core.csproj",\n    "mutation-level": "Standard"\n  }\n}\n',
  );
  assert.deepEqual([...fake.writes.keys()].sort(), [
    "/repo/.mutation-testing/stryker-core.json",
    "/repo/.mutation-testing/stryker.config.mjs",
    "/repo/.mutation-testing/summary/module-summary.md",
    "/repo/.mutation-testing/summary/survivors.csv",
    "/repo/tools/mutation/BASELINE.md",
  ]);
  assert.match(
    fake.stdout.join(""),
    /wrote \/repo\/tools\/mutation\/BASELINE\.md\n$/u,
  );
});

test("runMutationAuditCli runs a named setup .NET target in its isolated artefact directory", () => {
  // Arrange
  const config: MutationConfig = {
    schemaVersion: 3,
    setup: "trial",
    dotnet: MIXED_CONFIG.dotnet ?? [],
  };
  const fake = fakeEnvironment({ config });

  // Act
  const status = runMutationAuditCli(fake.environment);

  // Assert
  assert.equal(status, 0);
  assert.equal(
    fake.writes.has("/repo/.mutation-testing/trial/stryker-core.json"),
    true,
  );
  const dotnet = fake.calls.find(
    (call) => call.command === "dotnet" && call.args[0] === "stryker",
  );
  assert.ok(dotnet);
  const outputIndex = dotnet.args.indexOf("--output");
  assert.equal(
    dotnet.args[outputIndex + 1],
    "/repo/.mutation-testing/trial/core",
  );
});

test("runMutationAuditCli force run passes --force only to StrykerJS", () => {
  // Arrange
  const fake = fakeEnvironment({ args: ["--force"], concurrency: "16" });

  // Act
  const status = runMutationAuditCli(fake.environment);

  // Assert
  assert.equal(status, 0);
  const dotnet = fake.calls.find(
    (call) => call.command === "dotnet" && call.args[0] === "stryker",
  );
  assert.ok(dotnet);
  assert.equal(dotnet.args.includes("--force"), false);
  assert.match(String(dotnet.args.at(-1)), /16/u);
  const bash = fake.calls.find((call) => call.command === "/bin/bash");
  assert.ok(bash);
  assert.equal(
    bash.args[3],
    "node '/opt/mutation-harness/stryker/node_modules/@stryker-mutator/core/bin/stryker.js' run '/repo/.mutation-testing/stryker.config.mjs' '--force' 2>&1 | tee '/repo/.mutation-testing/run.log'",
  );
});

test("runMutationAuditCli short force flag passes --force to StrykerJS", () => {
  // Arrange
  const fake = fakeEnvironment({ args: ["-f"] });

  // Act
  const status = runMutationAuditCli(fake.environment);

  // Assert
  assert.equal(status, 0);
  const bash = fake.calls.find((call) => call.command === "/bin/bash");
  assert.ok(bash);
  assert.equal(bash.args[3]?.includes(`'--force'`), true);
});

test("runMutationAuditCli runs StrykerJS from its configured cwd", () => {
  // Arrange
  const config: MutationConfig = {
    schemaVersion: 3,
    setup: "default",
    stryker: {
      cwd: "frontend",
      runner: "tap",
      testGlobs: ["src/**/*.test.ts"],
      mutate: ["src/**/*.ts"],
    },
  };
  const fake = fakeEnvironment({ config });

  // Act
  const status = runMutationAuditCli(fake.environment);

  // Assert
  assert.equal(status, 0);
  const bash = fake.calls.find((call) => call.command === "/bin/bash");
  assert.ok(bash);
  assert.equal(bash.options?.cwd, "/repo/frontend");
});

test("runMutationAuditCli selects sorted tap test files minus exclusions for the generated config", () => {
  // Arrange
  const config: MutationConfig = {
    schemaVersion: 3,
    setup: "default",
    stryker: {
      cwd: ".",
      runner: "tap",
      testGlobs: ["tests/**/*.test.ts"],
      mutate: ["src/**/*.ts"],
      excludedTests: { "skip.test.ts": "spawns workers" },
    },
  };
  const fake = fakeEnvironment({
    config,
    fail: (command) =>
      command === "/usr/bin/git"
        ? {
            status: 0,
            stdout: "z.test.ts\n\n a.test.ts \nskip.test.ts\n",
            stderr: "",
          }
        : undefined,
  });

  // Act
  const status = runMutationAuditCli(fake.environment);

  // Assert
  assert.equal(status, 0);
  const moduleText =
    fake.writes.get("/repo/.mutation-testing/stryker.config.mjs") ?? "";
  const configJson = moduleText
    .replace(
      "// Generated by mutation-harness; do not edit.\nexport default ",
      "",
    )
    .replace(/;\n$/u, "");
  const generated = JSON.parse(configJson) as {
    tap: { testFiles: string[] };
  };
  assert.deepEqual(generated.tap.testFiles, ["a.test.ts", "z.test.ts"]);
});

test("runMutationAuditCli dotnet-only audit restores, runs one target and skips script summary", () => {
  // Arrange
  const config: MutationConfig = {
    schemaVersion: 3,
    setup: "default",
    dotnet: MIXED_CONFIG.dotnet ?? [],
  };
  const fake = fakeEnvironment({ config });

  // Act
  const status = runMutationAuditCli(fake.environment);

  // Assert
  assert.equal(status, 0);
  assert.equal(fake.calls.length, 2);
  assert.match(
    fake.stdout.join(""),
    /no stryker audit configured; summary skipped/u,
  );
  assert.match(
    fake.writes.get("/repo/tools/mutation/BASELINE.md") ?? "",
    /## \.NET audit/u,
  );
});

interface FailureCase {
  readonly scenario: string;
  readonly args?: readonly string[];
  readonly config?: MutationConfig;
  readonly files?: Map<string, string>;
  readonly fail?: (
    command: string,
    args: readonly string[],
  ) => MutationCommandResult | undefined;
  readonly expectedStatus: number;
  readonly expectedFragment: string;
}

// Why not use property here: fixed step-failure cases across orchestration stages, not generated inputs.
const FAILURE_CASES: readonly FailureCase[] = [
  {
    scenario: "coverage command failure",
    fail: (command, args) =>
      command === "/bin/sh" && args[0] === "-c"
        ? {
            status: 9,
            stdout: "",
            stderr: "coverage boom\n",
            error: "spawn failed",
          }
        : undefined,
    expectedStatus: 9,
    expectedFragment: "mutation audit step failed: coverage (status 9)",
  },
  {
    scenario: "dotnet tool restore failure",
    fail: (command, args) =>
      command === "dotnet" && args[0] === "tool"
        ? { status: 5, stdout: "", stderr: "restore boom\n" }
        : undefined,
    expectedStatus: 5,
    expectedFragment: "dotnet tool restore failed (status 5)",
  },
  {
    scenario: "dotnet target failure",
    fail: (command, args) =>
      command === "dotnet" && args[0] === "stryker"
        ? { status: 6, stdout: "", stderr: "stryker-net boom\n" }
        : undefined,
    expectedStatus: 6,
    expectedFragment: "dotnet stryker Core failed (status 6)",
  },
  {
    scenario: "git test selection failure",
    fail: (command) =>
      command === "/usr/bin/git"
        ? { status: 10, stdout: "", stderr: "git boom\n" }
        : undefined,
    expectedStatus: 10,
    expectedFragment: "git ls-files failed (status 10)",
  },
  {
    scenario: "StrykerJS script failure",
    fail: (command) =>
      command === "/bin/bash"
        ? { status: 7, stdout: "", stderr: "stryker-js boom\n" }
        : undefined,
    expectedStatus: 7,
    expectedFragment: "mutation audit step failed: StrykerJS (status 7)",
  },
  {
    scenario: "summary failure",
    config: {
      schemaVersion: 3,
      setup: "default",
      stryker: MIXED_CONFIG.stryker!,
    },
    files: new Map([
      [
        ".mutation-testing/lcov.info",
        "SF:src/core/a.mts\nDA:10,1\nend_of_record\n",
      ],
    ]),
    expectedStatus: 1,
    expectedFragment: "mutation audit step failed: summary (status 1)",
  },
  {
    scenario: "baseline failure",
    config: {
      schemaVersion: 3,
      setup: "default",
      stryker: MIXED_CONFIG.stryker!,
      dotnet: MIXED_CONFIG.dotnet!,
    },
    files: new Map([
      [
        ".mutation-testing/lcov.info",
        "SF:src/core/a.mts\nDA:10,1\nend_of_record\n",
      ],
      [".mutation-testing/report.json", SCRIPT_REPORT],
    ]),
    expectedStatus: 1,
    expectedFragment: "mutation audit step failed: baseline (status 1)",
  },
];

for (const row of FAILURE_CASES) {
  test(`runMutationAuditCli stops on ${row.scenario}`, () => {
    // Arrange
    const fake = fakeEnvironment({
      ...(row.args === undefined ? {} : { args: row.args }),
      ...(row.config === undefined ? {} : { config: row.config }),
      ...(row.files === undefined ? {} : { files: row.files }),
      ...(row.fail === undefined ? {} : { fail: row.fail }),
    });

    // Act
    const status = runMutationAuditCli(fake.environment);

    // Assert
    assert.equal(status, row.expectedStatus);
    assert.match(
      fake.stderr.join(""),
      new RegExp(row.expectedFragment.replace(/[()]/gu, "\\$&"), "u"),
    );
  });
}

test("runMutationAuditCli surfaces child stderr and spawn error on step failure", () => {
  // Arrange
  const fake = fakeEnvironment({
    fail: (command, args) =>
      command === "/bin/sh" && args[0] === "-c"
        ? {
            status: 3,
            stdout: "",
            stderr: "child stderr detail\n",
            error: "spawn ENOENT",
          }
        : undefined,
  });

  // Act
  const status = runMutationAuditCli(fake.environment);

  // Assert
  assert.equal(status, 3);
  assert.match(fake.stderr.join(""), /error: spawn ENOENT/u);
  assert.match(fake.stderr.join(""), /stderr: child stderr detail/u);
});

test("runMutationAuditCli summary failure stops before baseline", () => {
  // Arrange
  const config: MutationConfig = {
    schemaVersion: 3,
    setup: "default",
    stryker: MIXED_CONFIG.stryker!,
  };
  const fake = fakeEnvironment({
    config,
    files: new Map(),
  });

  // Act
  const status = runMutationAuditCli(fake.environment);

  // Assert
  assert.equal(status, 1);
  assert.equal(fake.writes.has("/repo/tools/mutation/BASELINE.md"), false);
});

test("runMutationDryCli generates the config and appends --dryRunOnly", () => {
  // Arrange
  const fake = fakeEnvironment({ config: MIXED_CONFIG });

  // Act
  const status = runMutationDryCli(fake.environment);

  // Assert
  assert.equal(status, 0);
  assert.deepEqual(fake.mkdirs, ["/repo/.mutation-testing"]);
  assert.deepEqual(fake.calls, [
    {
      command: "/usr/bin/git",
      args: ["ls-files", "-co", "--exclude-standard", "tests/**/*.test.ts"],
      options: {
        cwd: "/repo",
        env: { PATH: "/usr/bin" },
        stream: false,
      },
    },
    {
      command: "/bin/sh",
      args: [
        "-c",
        "node '/opt/mutation-harness/stryker/node_modules/@stryker-mutator/core/bin/stryker.js' run '/repo/.mutation-testing/stryker.config.mjs' '--dryRunOnly'",
      ],
      options: {
        cwd: "/repo",
        env: { PATH: "/usr/bin", MUTATION_CONCURRENCY: "4" },
        stream: true,
      },
    },
  ]);
  assert.equal(
    fake.writes.has("/repo/.mutation-testing/stryker.config.mjs"),
    true,
  );
});

test("runMutationDryCli stops before Stryker when tap test selection fails", () => {
  // Arrange
  const fake = fakeEnvironment({
    config: MIXED_CONFIG,
    fail: (command) =>
      command === "/usr/bin/git"
        ? { status: 12, stdout: "", stderr: "not a git repo\n" }
        : undefined,
  });

  // Act
  const status = runMutationDryCli(fake.environment);

  // Assert
  assert.equal(status, 12);
  assert.equal(
    fake.calls.some((call) => call.command === "/bin/sh"),
    false,
  );
  assert.match(fake.stderr.join(""), /git ls-files failed \(status 12\)/u);
});

test("runMutationDryCli skips git test selection for a Vitest runner", () => {
  // Arrange
  const config: MutationConfig = {
    schemaVersion: 3,
    setup: "default",
    stryker: {
      cwd: "frontend",
      runner: "vitest",
      vitestConfigFile: "frontend/vitest.config.ts",
      mutate: ["src/**/*.ts"],
    },
  };
  const fake = fakeEnvironment({ config });

  // Act
  const status = runMutationDryCli(fake.environment);

  // Assert
  assert.equal(status, 0);
  assert.equal(
    fake.calls.some((call) => call.command === "/usr/bin/git"),
    false,
  );
  assert.equal(fake.calls[0]?.options?.cwd, "/repo/frontend");
});

test("runMutationDryCli reports diagnostics for a failing dry command", () => {
  // Arrange
  const fake = fakeEnvironment({
    config: MIXED_CONFIG,
    fail: (command) =>
      command === "/bin/sh"
        ? {
            status: 8,
            stdout: "",
            stderr: "dry run failed\n",
          }
        : undefined,
  });

  // Act
  const status = runMutationDryCli(fake.environment);

  // Assert
  assert.equal(status, 8);
  assert.match(fake.stderr.join(""), /StrykerJS dry run failed \(status 8\)/u);
  assert.match(fake.stderr.join(""), /stderr: dry run failed/u);
});

test("runMutationDryCli rejects a config without StrykerJS", () => {
  // Arrange
  const fake = fakeEnvironment({
    config: { schemaVersion: 3, setup: "default" },
  });

  // Act
  const status = runMutationDryCli(fake.environment);

  // Assert
  assert.equal(status, 2);
  assert.equal(fake.calls.length, 0);
  assert.equal(
    fake.stderr.join(""),
    "no stryker audit configured for dry run\n",
  );
});

test("runMutationDryCli rejects invalid concurrency before running", () => {
  // Arrange
  const fake = fakeEnvironment({ config: MIXED_CONFIG, concurrency: "0" });

  // Act
  const status = runMutationDryCli(fake.environment);

  // Assert
  assert.equal(status, 2);
  assert.equal(fake.calls.length, 0);
  assert.match(fake.stderr.join(""), /got: 0\n$/u);
});

for (const arg of ["--help", "-h"]) {
  test(`runMutationDryCli ${arg} prints usage without effects`, () => {
    // Arrange
    const fake = fakeEnvironment({ args: [arg], config: MIXED_CONFIG });

    // Act
    const status = runMutationDryCli(fake.environment);

    // Assert
    assert.equal(status, 0);
    assert.equal(fake.calls.length, 0);
    assert.equal(fake.stdout.join(""), mutationAuditUsage());
  });
}

test("runMutationDryCli unknown argument returns two", () => {
  // Arrange
  const fake = fakeEnvironment({ args: ["--wat"], config: MIXED_CONFIG });

  // Act
  const status = runMutationDryCli(fake.environment);

  // Assert
  assert.equal(status, 2);
  assert.match(fake.stderr.join(""), /^unknown argument: --wat\n/u);
});
