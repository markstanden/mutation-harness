// Tests for src/core/mutation-commands.mts: coverage, summary, baseline and
// compare wiring over injected effects.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  commandFailureMessage,
  repoPath,
  runBaseline,
  runCompare,
  runCoverage,
  runSummary,
  type CompareIo,
  type CoverageIo,
  type MutationCommandResult,
  type ReportIo,
} from "./mutation-commands.mts";
import type { MutationConfig } from "./mutation-config.mts";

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

const STRYKER = {
  cwd: ".",
  runner: "tap" as const,
  testGlobs: ["tests/**/*.test.ts"],
  mutate: ["src/**/*.ts"],
};

const CONFIG: MutationConfig = {
  schemaVersion: 3,
  setup: "default",
  coverage: { command: "npm run test:coverage" },
  stryker: STRYKER,
  dotnet: [
    {
      name: "Core",
      testProjectDir: "tests/Core.Tests",
      strykerConfig: { "stryker-config": { project: "Core.csproj" } },
    },
  ],
};

function okResult(): MutationCommandResult {
  return { status: 0, stdout: "", stderr: "" };
}

function coverageHarness(
  config: MutationConfig = CONFIG,
  result: MutationCommandResult = okResult(),
  lcovExists = true,
): { io: CoverageIo; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    io: {
      root: "/repo",
      config,
      exists: (path) => {
        calls.push(`exists ${path}`);
        return lcovExists;
      },
      readFile: () => {
        calls.push("read");
        return "";
      },
      mkdir: (path) => calls.push(`mkdir ${path}`),
      copyFile: (from, to) => calls.push(`copy ${from} ${to}`),
      runCommand: (command, cwd) => {
        calls.push(`run ${command} ${cwd}`);
        return result;
      },
      error: (line) => calls.push(`error ${line}`),
    },
  };
}

function reportHarness({
  config = CONFIG,
  files = {
    ".mutation-testing/report.json": REPORT,
    ".mutation-testing/lcov.info":
      "SF:src/core/a.mts\nDA:10,1\nend_of_record\n",
    ".mutation-testing/core/reports/mutation-report.json": DOTNET_REPORT,
    ".mutation-testing/run.log": "net 42.5 ms",
  },
}: {
  config?: MutationConfig;
  files?: Record<string, string>;
} = {}): {
  io: ReportIo;
  writes: Map<string, string>;
  logs: string[];
  mkdirs: string[];
} {
  const writes = new Map<string, string>();
  const logs: string[] = [];
  const mkdirs: string[] = [];
  const relative = (path: string) =>
    path.startsWith("/repo/") ? path.slice("/repo/".length) : path;
  return {
    writes,
    logs,
    mkdirs,
    io: {
      root: "/repo",
      config,
      readFile: (path) => {
        const value = files[relative(path)];
        if (value === undefined) {
          throw new Error(`unexpected read: ${path}`);
        }
        return value;
      },
      exists: (path) => relative(path) in files,
      mkdir: (path) => mkdirs.push(path),
      writeFile: (path, content) => writes.set(path, content),
      log: (line) => logs.push(line),
      error: (line) => logs.push(`error ${line}`),
    },
  };
}

test("repoPath joins segments without doubling the root slash", () => {
  // Act & Assert
  assert.deepEqual(
    [repoPath("/repo", "a/b"), repoPath("/repo/", "a"), repoPath("/", "a")],
    ["/repo/a/b", "/repo/a", "/a"],
  );
});

test("commandFailureMessage includes status, spawn error and stderr", () => {
  // Act
  const message = commandFailureMessage("audit step", {
    status: 9,
    stdout: "",
    stderr: "boom\n",
    error: "spawn failed",
  });

  // Assert
  assert.equal(
    message,
    "audit step failed (status 9)\nerror: spawn failed\nstderr: boom\n",
  );
});

test("commandFailureMessage omits empty error and stderr detail", () => {
  // Act & Assert
  assert.equal(
    commandFailureMessage("audit step", {
      status: 4,
      stdout: "",
      stderr: "  ",
      error: "  ",
    }),
    "audit step failed (status 4)\n",
  );
});

test("runCoverage runs the configured command from the repo root and copies lcov", () => {
  // Arrange
  const { io, calls } = coverageHarness();

  // Act
  const status = runCoverage(io);

  // Assert
  assert.equal(status, 0);
  assert.deepEqual(calls, [
    "run npm run test:coverage /repo",
    "exists /repo/coverage/lcov.info",
    "mkdir /repo/.mutation-testing",
    "copy /repo/coverage/lcov.info /repo/.mutation-testing/lcov.info",
  ]);
});

test("runCoverage copies lcov into the named setup artefact directory", () => {
  // Arrange
  const { io, calls } = coverageHarness({ ...CONFIG, setup: "trial" });

  // Act
  const status = runCoverage(io);

  // Assert
  assert.equal(status, 0);
  assert.deepEqual(calls, [
    "run npm run test:coverage /repo",
    "exists /repo/coverage/lcov.info",
    "mkdir /repo/.mutation-testing/trial",
    "copy /repo/coverage/lcov.info /repo/.mutation-testing/trial/lcov.info",
  ]);
});

test("runCoverage rejects a config without a coverage command", () => {
  // Arrange
  const { io, calls } = coverageHarness({ schemaVersion: 3, setup: "default" });

  // Act
  const status = runCoverage(io);

  // Assert
  assert.equal(status, 1);
  assert.deepEqual(calls, ["error no coverage command in mutation config"]);
});

test("runCoverage returns the command status and reports stderr", () => {
  // Arrange
  const { io, calls } = coverageHarness(CONFIG, {
    status: 7,
    stdout: "",
    stderr: "coverage broke\n",
  });

  // Act
  const status = runCoverage(io);

  // Assert
  assert.equal(status, 7);
  assert.equal(calls.length, 2);
  assert.match(calls[1] ?? "", /^error coverage command failed \(status 7\)/u);
  assert.match(calls[1] ?? "", /stderr: coverage broke/u);
});

test("runCoverage fails when the coverage command does not write lcov", () => {
  // Arrange
  const { io, calls } = coverageHarness(CONFIG, okResult(), false);

  // Act
  const status = runCoverage(io);

  // Assert
  assert.equal(status, 1);
  assert.match(
    calls[2] ?? "",
    /^error Missing coverage report \/repo\/coverage\/lcov\.info/u,
  );
});

test("runSummary writes summary markdown and survivor ledger for a configured script audit", () => {
  // Arrange
  const { io, writes, logs, mkdirs } = reportHarness();

  // Act
  const status = runSummary(io);

  // Assert
  assert.equal(status, 0);
  assert.deepEqual(mkdirs, ["/repo/.mutation-testing/summary"]);
  assert.deepEqual([...writes.keys()].sort(), [
    "/repo/.mutation-testing/summary/module-summary.md",
    "/repo/.mutation-testing/summary/survivors.csv",
  ]);
  assert.match(
    writes.get("/repo/.mutation-testing/summary/survivors.csv") ?? "",
    /src\/core\/a\.mts/u,
  );
  assert.match(logs[0] ?? "", /^total=1 killed=0/u);
});

test("runSummary reads and writes within the named setup artefact directory", () => {
  // Arrange
  const { io, writes, logs, mkdirs } = reportHarness({
    config: { ...CONFIG, setup: "trial" },
    files: {
      ".mutation-testing/trial/report.json": REPORT,
      ".mutation-testing/trial/lcov.info":
        "SF:src/core/a.mts\nDA:10,1\nend_of_record\n",
      ".mutation-testing/trial/run.log": "net 42.5 ms",
    },
  });

  // Act
  const status = runSummary(io);

  // Assert
  assert.equal(status, 0);
  assert.deepEqual(mkdirs, ["/repo/.mutation-testing/trial/summary"]);
  assert.deepEqual([...writes.keys()].sort(), [
    "/repo/.mutation-testing/trial/summary/module-summary.md",
    "/repo/.mutation-testing/trial/summary/survivors.csv",
  ]);
  assert.match(
    writes.get("/repo/.mutation-testing/trial/summary/survivors.csv") ?? "",
    /src\/core\/a\.mts/u,
  );
  assert.match(logs[0] ?? "", /^total=1 killed=0/u);
});

test("runSummary skips cleanly when no script audit is configured", () => {
  // Arrange
  const { io, logs, writes } = reportHarness({
    config: { schemaVersion: 3, setup: "default" },
  });

  // Act
  const status = runSummary(io);

  // Assert
  assert.equal(status, 0);
  assert.deepEqual(logs, ["no stryker audit configured; summary skipped"]);
  assert.equal(writes.size, 0);
});

test("runSummary fails on a missing script report", () => {
  // Arrange
  const { io, logs } = reportHarness({ files: {} });

  // Act
  const status = runSummary(io);

  // Assert
  assert.equal(status, 1);
  assert.match(
    logs[0] ?? "",
    /error Missing mutation report \/repo\/\.mutation-testing\/report\.json/u,
  );
});

test("runSummary fails on an invalid script report", () => {
  // Arrange
  const { io, logs } = reportHarness({
    files: { ".mutation-testing/report.json": "{not json" },
  });

  // Act
  const status = runSummary(io);

  // Assert
  assert.equal(status, 1);
  assert.match(logs[0] ?? "", /error Invalid mutation report/u);
});

test("runSummary reports an unreadable script report", () => {
  // Arrange
  const { io, logs } = reportHarness();
  io.readFile = () => {
    throw new Error("disk error");
  };

  // Act
  const status = runSummary(io);

  // Assert
  assert.equal(status, 1);
  assert.match(logs[0] ?? "", /Failed to read .*disk error/u);
});

test("runSummary fails on a missing lcov report", () => {
  // Arrange
  const { io, logs } = reportHarness({
    files: {
      ".mutation-testing/report.json": REPORT,
      ".mutation-testing/run.log": "",
    },
  });

  // Act
  const status = runSummary(io);

  // Assert
  assert.equal(status, 1);
  assert.match(
    logs[0] ?? "",
    /error Missing coverage report \/repo\/\.mutation-testing\/lcov\.info/u,
  );
});

test("runSummary succeeds for a stryker-only config without coverage or lcov", () => {
  // Arrange
  const { io, writes } = reportHarness({
    config: { schemaVersion: 3, setup: "default", stryker: STRYKER },
    files: { ".mutation-testing/report.json": REPORT },
  });

  // Act
  const status = runSummary(io);

  // Assert
  assert.equal(status, 0);
  assert.equal(
    writes.has("/repo/.mutation-testing/summary/module-summary.md"),
    true,
  );
});

test("runSummary uses an existing lcov for a stryker-only config", () => {
  // Arrange
  const { io, writes } = reportHarness({
    config: { schemaVersion: 3, setup: "default", stryker: STRYKER },
    files: {
      ".mutation-testing/report.json": REPORT,
      ".mutation-testing/lcov.info":
        "SF:src/core/a.mts\nDA:10,1\nend_of_record\n",
    },
  });

  // Act
  const status = runSummary(io);

  // Assert
  assert.equal(status, 0);
  assert.match(
    writes.get("/repo/.mutation-testing/summary/module-summary.md") ?? "",
    /\| 1 \| 1 \|/u,
  );
});

test("runSummary fails when the optional lcov cannot be read", () => {
  // Arrange
  const { io, logs } = reportHarness({
    config: { schemaVersion: 3, setup: "default", stryker: STRYKER },
    files: {
      ".mutation-testing/report.json": REPORT,
      ".mutation-testing/lcov.info": "SF:src/core/a.mts\n",
    },
  });
  const originalRead = io.readFile;
  io.readFile = (path) => {
    if (path.endsWith("lcov.info")) {
      throw new Error("disk error");
    }
    return originalRead(path);
  };

  // Act
  const status = runSummary(io);

  // Assert
  assert.equal(status, 1);
  assert.match(logs[0] ?? "", /Failed to read .*disk error/u);
});

test("runSummary fails when the optional run log cannot be read", () => {
  // Arrange
  const { io, logs } = reportHarness({
    config: { schemaVersion: 3, setup: "default", stryker: STRYKER },
    files: {
      ".mutation-testing/report.json": REPORT,
      ".mutation-testing/run.log": "net 1 ms",
    },
  });
  const originalRead = io.readFile;
  io.readFile = (path) => {
    if (path.endsWith("run.log")) {
      throw new Error("disk error");
    }
    return originalRead(path);
  };

  // Act
  const status = runSummary(io);

  // Assert
  assert.equal(status, 1);
  assert.match(logs[0] ?? "", /Failed to read .*run\.log: .*disk error/u);
});

test("runBaseline succeeds for a stryker-only config without lcov", () => {
  // Arrange
  const { io, writes } = reportHarness({
    config: { schemaVersion: 3, setup: "default", stryker: STRYKER },
    files: { ".mutation-testing/report.json": REPORT },
  });

  // Act
  const status = runBaseline(io);

  // Assert
  assert.equal(status, 0);
  assert.match(
    writes.get("/repo/tools/mutation/BASELINE.md") ?? "",
    /## Script audit/u,
  );
});

test("runBaseline fails when the optional run log cannot be read", () => {
  // Arrange
  const { io, logs } = reportHarness({
    config: { schemaVersion: 3, setup: "default", stryker: STRYKER },
    files: {
      ".mutation-testing/report.json": REPORT,
      ".mutation-testing/run.log": "net 1 ms",
    },
  });
  const originalRead = io.readFile;
  io.readFile = (path) => {
    if (path.endsWith("run.log")) {
      throw new Error("disk error");
    }
    return originalRead(path);
  };

  // Act
  const status = runBaseline(io);

  // Assert
  assert.equal(status, 1);
  assert.match(logs[0] ?? "", /Failed to read .*run\.log: .*disk error/u);
});

test("runBaseline renders .NET targets and the script audit and writes BASELINE.md", () => {
  // Arrange
  const { io, writes, logs } = reportHarness();

  // Act
  const status = runBaseline(io);

  // Assert
  assert.equal(status, 0);
  assert.deepEqual([...writes.keys()], ["/repo/tools/mutation/BASELINE.md"]);
  const markdown = writes.get("/repo/tools/mutation/BASELINE.md") ?? "";
  assert.match(markdown, /\| Core\s+\|/u);
  assert.match(markdown, /## Script audit/u);
  assert.match(markdown, /Dry-run net:\*\* 43 ms/u);
  assert.deepEqual(logs, ["wrote /repo/tools/mutation/BASELINE.md"]);
});

test("runBaseline reads and writes within the named setup artefact directory", () => {
  // Arrange
  const { io, writes, logs, mkdirs } = reportHarness({
    config: { ...CONFIG, setup: "trial" },
    files: {
      ".mutation-testing/trial/report.json": REPORT,
      ".mutation-testing/trial/lcov.info":
        "SF:src/core/a.mts\nDA:10,1\nend_of_record\n",
      ".mutation-testing/trial/core/reports/mutation-report.json":
        DOTNET_REPORT,
      ".mutation-testing/trial/run.log": "net 42.5 ms",
    },
  });

  // Act
  const status = runBaseline(io);

  // Assert
  assert.equal(status, 0);
  assert.deepEqual(mkdirs, ["/repo/.mutation-testing/trial"]);
  assert.deepEqual(
    [...writes.keys()],
    ["/repo/.mutation-testing/trial/BASELINE.md"],
  );
  const markdown =
    writes.get("/repo/.mutation-testing/trial/BASELINE.md") ?? "";
  assert.match(markdown, /\| Core\s+\|/u);
  assert.match(markdown, /## Script audit/u);
  assert.deepEqual(logs, ["wrote /repo/.mutation-testing/trial/BASELINE.md"]);
});

test("runBaseline works for a .NET-only config without lcov or run log", () => {
  // Arrange
  const { io, writes } = reportHarness({
    config: {
      schemaVersion: 3,
      setup: "default",
      dotnet: CONFIG.dotnet ?? [],
    },
    files: {
      ".mutation-testing/core/reports/mutation-report.json": DOTNET_REPORT,
    },
  });

  // Act
  const status = runBaseline(io);

  // Assert
  assert.equal(status, 0);
  const markdown = writes.get("/repo/tools/mutation/BASELINE.md") ?? "";
  assert.match(markdown, /## \.NET audit/u);
  assert.doesNotMatch(markdown, /## Script audit/u);
});

test("runBaseline fails on a missing .NET target report", () => {
  // Arrange
  const { io, logs } = reportHarness({ files: {} });

  // Act
  const status = runBaseline(io);

  // Assert
  assert.equal(status, 1);
  assert.match(
    logs[0] ?? "",
    /Missing mutation report .*mutation-report\.json/u,
  );
});

test("runBaseline fails on a missing script report", () => {
  // Arrange
  const { io, logs } = reportHarness({
    files: {
      ".mutation-testing/core/reports/mutation-report.json": DOTNET_REPORT,
    },
  });

  // Act
  const status = runBaseline(io);

  // Assert
  assert.equal(status, 1);
  assert.match(logs[0] ?? "", /Missing mutation report .*report\.json/u);
});

test("runBaseline fails on a missing lcov report for a script audit", () => {
  // Arrange
  const { io, logs } = reportHarness({
    files: {
      ".mutation-testing/core/reports/mutation-report.json": DOTNET_REPORT,
      ".mutation-testing/report.json": REPORT,
    },
  });

  // Act
  const status = runBaseline(io);

  // Assert
  assert.equal(status, 1);
  assert.match(logs[0] ?? "", /Missing coverage report .*lcov\.info/u);
});

function compareHarness({
  argv = ["before.json", "after.json"] as string[],
  files = {
    "before.json": REPORT,
    "after.json": REPORT,
    "before.csv": "file,line,column,status,mutator,replacement\n",
    "after.csv": "file,line,column,status,mutator,replacement\n",
  },
}: {
  argv?: readonly string[];
  files?: Record<string, string>;
} = {}): {
  io: CompareIo;
  writes: Map<string, string>;
  logs: string[];
  mkdirs: string[];
} {
  const writes = new Map<string, string>();
  const logs: string[] = [];
  const mkdirs: string[] = [];
  return {
    writes,
    logs,
    mkdirs,
    io: {
      argv,
      exists: (path) => path in files,
      readFile: (path) => {
        const value = files[path];
        if (value === undefined) {
          throw new Error(`unexpected read: ${path}`);
        }
        return value;
      },
      mkdir: (path) => mkdirs.push(path),
      writeFile: (path, content) => writes.set(path, content),
      log: (line) => logs.push(line),
      error: (line) => logs.push(`error ${line}`),
    },
  };
}

test("runCompare requires two paths", () => {
  // Arrange
  const { io, logs } = compareHarness({ argv: ["before.json"] });

  // Act
  const status = runCompare(io);

  // Assert
  assert.equal(status, 2);
  assert.match(logs[0] ?? "", /^error usage: compare /u);
});

test("runCompare rejects mixing a report and a ledger", () => {
  // Arrange
  const { io, logs } = compareHarness({
    argv: ["before.json", "after.csv"],
  });

  // Act
  const status = runCompare(io);

  // Assert
  assert.equal(status, 2);
  assert.match(
    logs[0] ?? "",
    /compare takes two Stryker report\.json files or two survivor CSV ledgers/u,
  );
});

test("runCompare compares two reports and optionally writes compare.md", () => {
  // Arrange
  const { io, logs, mkdirs, writes } = compareHarness({
    argv: ["before.json", "after.json", "out"],
  });

  // Act
  const status = runCompare(io);

  // Assert
  assert.equal(status, 0);
  assert.match(logs[0] ?? "", /^added=0 removed=0/u);
  assert.deepEqual(mkdirs, ["out"]);
  assert.deepEqual([...writes.keys()], ["out/compare.md"]);
});

test("runCompare compares two CSV ledgers", () => {
  // Arrange
  const { io, logs } = compareHarness({
    argv: ["before.csv", "after.csv"],
  });

  // Act
  const status = runCompare(io);

  // Assert
  assert.equal(status, 0);
  assert.equal(logs[0], "added=0 removed=0 unchanged=0 converted=0");
});

test("runCompare fails on a missing report", () => {
  // Arrange
  const { io, logs } = compareHarness({
    argv: ["before.json", "after.json"],
    files: { "after.json": REPORT },
  });

  // Act
  const status = runCompare(io);

  // Assert
  assert.equal(status, 1);
  assert.match(logs[0] ?? "", /Missing mutation report before\.json/u);
});

test("runCompare fails on a missing after report", () => {
  // Arrange
  const { io, logs } = compareHarness({
    argv: ["before.json", "after.json"],
    files: { "before.json": REPORT },
  });

  // Act
  const status = runCompare(io);

  // Assert
  assert.equal(status, 1);
  assert.match(logs[0] ?? "", /Missing mutation report after\.json/u);
});

test("runCompare fails on a missing before ledger", () => {
  // Arrange
  const { io, logs } = compareHarness({
    argv: ["before.csv", "after.csv"],
    files: { "after.csv": "" },
  });

  // Act
  const status = runCompare(io);

  // Assert
  assert.equal(status, 1);
  assert.match(logs[0] ?? "", /Missing survivor ledger before\.csv/u);
});

test("runCompare fails on a missing after ledger", () => {
  // Arrange
  const { io, logs } = compareHarness({
    argv: ["before.csv", "after.csv"],
    files: { "before.csv": "" },
  });

  // Act
  const status = runCompare(io);

  // Assert
  assert.equal(status, 1);
  assert.match(logs[0] ?? "", /Missing survivor ledger after\.csv/u);
});

test("runCompare rejects more than three arguments", () => {
  // Arrange
  const { io, logs } = compareHarness({
    argv: ["before.json", "after.json", "out", "stray"],
  });

  // Act
  const status = runCompare(io);

  // Assert
  assert.equal(status, 2);
  assert.match(logs[0] ?? "", /^error usage: compare /u);
});

test("runCompare accepts reports with testFiles entries", () => {
  // Arrange
  const valid = JSON.stringify({
    files: {},
    testFiles: {
      "a.test.mts": { tests: [{ id: "1", name: "a" }] },
      "b.test.mts": {},
    },
  });
  const { io, logs } = compareHarness({
    argv: ["before.json", "after.json"],
    files: { "before.json": valid, "after.json": valid },
  });

  // Act
  const status = runCompare(io);

  // Assert
  assert.equal(status, 0);
  assert.match(logs[0] ?? "", /^added=0 removed=0/u);
});

// Why not use property here: fixed malformed report shapes pin each validation branch and diagnostic, not generated JSON.
for (const row of [
  {
    scenario: "a null report",
    content: "null",
    fragment: "expected a JSON object",
  },
  {
    scenario: "an array report",
    content: "[]",
    fragment: "expected a JSON object",
  },
  {
    scenario: "a primitive report",
    content: "1",
    fragment: "expected a JSON object",
  },
  {
    scenario: "a missing files map",
    content: "{}",
    fragment: "expected files to be an object",
  },
  {
    scenario: "a null files map",
    content: '{"files":null}',
    fragment: "expected files to be an object",
  },
  {
    scenario: "a null file entry",
    content: '{"files":{"a.mts":null}}',
    fragment: "expected a mutants array on a.mts",
  },
  {
    scenario: "a non-array mutants value",
    content: '{"files":{"a.mts":{"mutants":"no"}}}',
    fragment: "expected a mutants array on a.mts",
  },
  {
    scenario: "a non-object testFiles map",
    content: '{"files":{},"testFiles":[]}',
    fragment: "expected testFiles to be an object",
  },
  {
    scenario: "a null test file entry",
    content: '{"files":{},"testFiles":{"a.test.mts":null}}',
    fragment: "expected a tests array on a.test.mts",
  },
  {
    scenario: "a non-array tests value",
    content: '{"files":{},"testFiles":{"a.test.mts":{"tests":"no"}}}',
    fragment: "expected a tests array on a.test.mts",
  },
]) {
  test(`runCompare rejects a report with ${row.scenario}`, () => {
    // Arrange
    const { io, logs } = compareHarness({
      argv: ["before.json", "after.json"],
      files: { "before.json": row.content, "after.json": REPORT },
    });

    // Act
    const status = runCompare(io);

    // Assert
    assert.equal(status, 1);
    assert.match(
      logs[0] ?? "",
      new RegExp(
        `^error Invalid mutation report before\\.json: ${row.fragment}`,
        "u",
      ),
    );
  });
}
