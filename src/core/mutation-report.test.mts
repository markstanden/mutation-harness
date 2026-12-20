import assert from "node:assert/strict";
import { test } from "node:test";

import {
  codepointOrder,
  compareMutationReports,
  compareReport,
  compareSurvivors,
  lineHitsFromLcov,
  mutantRecord,
  parseDryRunNetMs,
  parseSurvivorsCsv,
  renderMutationBaseline,
  summariseMutation,
  survivorKey,
  type Mutant,
  type MutationBaselineReports,
  type MutationReport,
  type Survivor,
} from "./mutation-report.mts";

/** One ledger row, with the identity fields a test does not vary. */
function survivor(overrides: Partial<Survivor> = {}): Survivor {
  return {
    file: "lib/a.mts",
    line: 10,
    column: 5,
    status: "Survived",
    mutator: "ConditionalExpression",
    replacement: "false",
    ...overrides,
  };
}

function mutant(
  status: string,
  line: number,
  overrides: Partial<{
    mutatorName: string;
    replacement: string;
    column: number;
    coveredBy: string[];
  }> = {},
): Mutant {
  return {
    mutatorName: overrides.mutatorName ?? "ConditionalExpression",
    replacement: overrides.replacement ?? "false",
    status,
    coveredBy: overrides.coveredBy ?? [],
    location: { start: { line, column: overrides.column ?? 1 } },
  };
}

function report(
  files: MutationReport["files"],
  testFiles: MutationReport["testFiles"] = {},
): MutationReport {
  return { files, testFiles };
}

function statusMutants(...statuses: readonly string[]): {
  mutants: Mutant[];
} {
  return {
    mutants: statuses.map((status, index) => mutant(status, index + 1)),
  };
}

test("renderMutationBaseline renders counts, scores and grouped module table for mixed reports", () => {
  // Arrange
  const reports: MutationBaselineReports = {
    dotnet: [
      {
        name: "Core",
        report: report({
          "src/Core/Greeter.cs": statusMutants("Killed", "Ignored"),
        }),
      },
      {
        name: "Adapters",
        report: report({
          "src/Adapters/Sink.cs": statusMutants(
            "Killed",
            "Survived",
            "Timeout",
            "NoCoverage",
            "RuntimeError",
          ),
        }),
      },
    ],
    scripts: report(
      {
        "scripts/core/noisy.mts": {
          mutants: [
            mutant("Killed", 1),
            mutant("Survived", 2),
            mutant("NoCoverage", 3),
          ],
        },
        "scripts/adapters/env.mts": {
          mutants: [mutant("Killed", 2)],
        },
        "scripts/core/quiet.mts": {
          mutants: [mutant("Timeout", 2, { coveredBy: ["1", "2"] })],
        },
      },
      {
        "tests/a.test.mts": {
          tests: [
            { id: "1", name: "a" },
            { id: "2", name: "a second" },
          ],
        },
        "tests/b.test.mts": { tests: [{ id: "3", name: "b" }] },
        "tests/empty.test.mts": { tests: [] },
      },
    ),
  };
  const lcov = [
    "SF:scripts/core/noisy.mts",
    "DA:2,1",
    "DA:3,0",
    "end_of_record",
    "SF:scripts/adapters/env.mts",
    "DA:2,1",
    "end_of_record",
    "",
  ].join("\n");

  // Act
  const markdown = renderMutationBaseline(reports, {
    lcov,
    dryRunNetMs: 1234,
  });

  // Assert
  assert.equal(
    markdown,
    [
      "# Mutation audit baseline",
      "",
      "Generated from the Stryker JSON reports, fresh lcov and run log under `.mutation-testing/`",
      "by the mutation-harness engine. Raw reports remain gitignored; compare",
      "later audits against these counts.",
      "",
      "## .NET audit",
      "",
      "| Target   | Created | Ignored | Tested | Killed | Survived | Timeout | No coverage | Errors |  Score |",
      "| -------- | ------: | ------: | -----: | -----: | -------: | ------: | ----------: | -----: | -----: |",
      "| Core     |       2 |       1 |      1 |      1 |        0 |       0 |           0 |      0 | 100.00 |",
      "| Adapters |       5 |       0 |      5 |      1 |        1 |       1 |           1 |      1 |  50.00 |",
      "",
      "Ignored mutants are skipped before the test run; errors are excluded from",
      "the score.",
      "",
      "## Script audit",
      "",
      "- **Scope:** 3 source files, 5 mutants.",
      "- **Test selection:** 3 test files.",
      "- **Result:** 2 killed, 1 survived, 1 timeout, 1 no coverage, 0 errors.",
      "- **Scores:** 60.00% total, 75.00% covered, 40.00% strict kills (timeouts excluded).",
      "- **Dry-run net:** 1234 ms (the timeout comparison input).",
      "- **Timeout fan-out:** coveredBy median 2, p90 2, max 2 (n=1).",
      "- **Not covering:** 1 — `tests/b.test.mts`.",
      "",
      "| Module             | Mutants | Killed | Survived | Timeout | No cov |      Score |    Covered | Survivor lines | Covered survivor lines |",
      "| ------------------ | ------: | -----: | -------: | ------: | -----: | ---------: | ---------: | -------------: | ---------------------: |",
      "| `scripts/adapters` |       1 |      1 |        0 |       0 |      0 |    100.00% |    100.00% |              0 |                      0 |",
      "| `env.mts`          |       1 |      1 |        0 |       0 |      0 |    100.00% |    100.00% |              0 |                      0 |",
      "| `scripts/core`     |       4 |      1 |        1 |       1 |      1 |     50.00% |     66.67% |              1 |                      1 |",
      "| `noisy.mts`        |       3 |      1 |        1 |       0 |      1 |     33.33% |     50.00% |              1 |                      1 |",
      "| `quiet.mts`        |       1 |      0 |        0 |       1 |      0 |    100.00% |    100.00% |              0 |                      0 |",
      "| **All**            |   **5** |  **2** |    **1** |   **1** |  **1** | **60.00%** | **75.00%** |          **—** |                  **—** |",
      "",
      "Survivors are audit follow-up, not a gate failure; triage by survivor cluster",
      "rather than relying on the aggregate score alone.",
      "",
    ].join("\n"),
  );
});

test("renderMutationBaseline sorts groups and modules alphabetically for unsorted paths", () => {
  // Arrange
  const reports: MutationBaselineReports = {
    dotnet: [],
    scripts: report({
      "scripts/core/zeta.mts": statusMutants("Killed"),
      "scripts/core/alpha.mts": statusMutants("Killed"),
      "scripts/adapters/zeta.mts": statusMutants("Killed"),
      "scripts/adapters/alpha.mts": statusMutants("Killed"),
      "scripts/core/middle.mts": statusMutants("Killed"),
      "scripts/adapters/middle.mts": statusMutants("Killed"),
    }),
  };

  // Act
  const markdown = renderMutationBaseline(reports);

  // Assert
  assert.deepEqual(
    markdown
      .split("\n")
      .filter((line) => line.startsWith("| `"))
      .map((line) => line.match(/^\| `([^`]+)`/u)?.[1]),
    [
      "scripts/adapters",
      "alpha.mts",
      "middle.mts",
      "zeta.mts",
      "scripts/core",
      "alpha.mts",
      "middle.mts",
      "zeta.mts",
    ],
  );
});

test("renderMutationBaseline sorts prefix-divergent group names lexically", () => {
  // Arrange
  const reports: MutationBaselineReports = {
    dotnet: [],
    scripts: report({
      "scripts/core/a.mts": statusMutants("Killed"),
      "scripts/core-extra/b.mts": statusMutants("Killed"),
    }),
  };

  // Act
  const markdown = renderMutationBaseline(reports);

  // Assert
  assert.deepEqual(
    markdown
      .split("\n")
      .filter((line) => line.startsWith("| `"))
      .map((line) => line.match(/^\| `([^`]+)`/u)?.[1]),
    ["scripts/core", "a.mts", "scripts/core-extra", "b.mts"],
  );
});

test("renderMutationBaseline omits optional script notes when only ignored mutants exist", () => {
  // Arrange
  const ignored = report({
    "src/Core/Greeter.cs": statusMutants("Ignored"),
  });
  const reports: MutationBaselineReports = {
    dotnet: [{ name: "Core", report: ignored }],
    scripts: report({}),
  };

  // Act
  const markdown = renderMutationBaseline(reports);

  // Assert
  assert.equal(
    markdown.split("\n").find((line) => line.startsWith("- **Result:**")),
    "- **Result:** 0 killed, 0 survived, 0 timeout, 0 no coverage, 0 errors.",
  );
  assert.equal(
    markdown.split("\n").find((line) => line.startsWith("- **Scores:**")),
    "- **Scores:** 0.00% total, 0.00% covered, 0.00% strict kills (timeouts excluded).",
  );
  assert.doesNotMatch(markdown, /\*\*Dry-run net:\*\*/u);
  assert.doesNotMatch(markdown, /\*\*Timeout fan-out:\*\*/u);
  assert.doesNotMatch(markdown, /\*\*Not covering:\*\*/u);
});

test("renderMutationBaseline counts only error statuses for ignored and runtime errors", () => {
  // Arrange
  const reports: MutationBaselineReports = {
    dotnet: [],
    scripts: report({
      "scripts/core/a.mts": {
        mutants: [
          mutant("Killed", 1),
          mutant("Ignored", 2),
          mutant("RuntimeError", 3),
          mutant("CompileError", 4),
        ],
      },
    }),
  };

  // Act
  const markdown = renderMutationBaseline(reports);

  // Assert
  assert.deepEqual(
    markdown
      .split("\n")
      .filter(
        (line) =>
          line.startsWith("- **Result:**") || line.startsWith("- **Scores:**"),
      ),
    [
      "- **Result:** 1 killed, 0 survived, 0 timeout, 0 no coverage, 2 errors.",
      "- **Scores:** 100.00% total, 100.00% covered, 100.00% strict kills (timeouts excluded).",
    ],
  );
});

test("parseDryRunNetMs reads net milliseconds from an ANSI log", () => {
  // Arrange
  const log =
    "\u001b[32m06:48:36 (14508) INFO DryRunExecutor\u001b[39m Initial test run succeeded. Ran 103 tests in 18 seconds (net 10945.133901000001 ms, overhead 7318.866098999999 ms).\n";

  // Act & Assert
  assert.equal(parseDryRunNetMs(log), 10945.133901000001);
});

test("parseDryRunNetMs returns null when the line is missing", () => {
  // Act & Assert
  assert.equal(parseDryRunNetMs("no dry run here"), null);
});

test("lineHitsFromLcov keeps the larger count for a duplicate record", () => {
  // Arrange
  const lcov = [
    "SF:scripts/core/a.mts",
    "DA:10,0",
    "DA:11,2",
    "end_of_record",
    "SF:scripts/core/a.mts",
    "DA:10,3",
    "end_of_record",
  ].join("\n");

  // Act
  const hits = lineHitsFromLcov(lcov);

  // Assert
  assert.equal(hits.get("scripts/core/a.mts")?.get(10), 3);
  assert.equal(hits.get("scripts/core/a.mts")?.get(11), 2);
});

test("lineHitsFromLcov ignores lines outside a file record", () => {
  // Act
  const hits = lineHitsFromLcov(
    "DA:1,1\nSF:scripts/core/a.mts\nDA:2,1\nend_of_record\nDA:3,1\n",
  );

  // Assert
  assert.equal(hits.get("scripts/core/a.mts")?.get(1), undefined);
  assert.equal(hits.get("scripts/core/a.mts")?.get(2), 1);
  assert.equal(hits.get("scripts/core/a.mts")?.get(3), undefined);
});

// Why not use property here: the mutant statuses and CSV quoting are a fixed
// ledger contract, not a law over generated inputs.
const MUTANT_RECORD_CASES: readonly {
  readonly name: string;
  readonly status: string;
  readonly replacement?: string;
  readonly expected: {
    readonly status: string;
    readonly survivorMutator: string | null;
    readonly ledgerRow: string | null;
  };
}[] = [
  {
    name: "Survived",
    status: "Survived",
    expected: {
      status: "Survived",
      survivorMutator: "ConditionalExpression",
      ledgerRow:
        'scripts/core/a.mts,3,1,Survived,ConditionalExpression,"false"',
    },
  },
  {
    name: "SurvivedQuotedReplacement",
    status: "Survived",
    replacement: 'a "b"',
    expected: {
      status: "Survived",
      survivorMutator: "ConditionalExpression",
      ledgerRow:
        'scripts/core/a.mts,3,1,Survived,ConditionalExpression,"a ""b"""',
    },
  },
  {
    name: "SurvivedMultilineReplacement",
    status: "Survived",
    replacement: "a\r\nb\nc",
    expected: {
      status: "Survived",
      survivorMutator: "ConditionalExpression",
      ledgerRow:
        'scripts/core/a.mts,3,1,Survived,ConditionalExpression,"a\\nb\\nc"',
    },
  },
  {
    name: "NoCoverage",
    status: "NoCoverage",
    expected: {
      status: "NoCoverage",
      survivorMutator: null,
      ledgerRow:
        'scripts/core/a.mts,3,1,NoCoverage,ConditionalExpression,"false"',
    },
  },
  {
    name: "Killed",
    status: "Killed",
    expected: {
      status: "Killed",
      survivorMutator: null,
      ledgerRow: null,
    },
  },
];

for (const row of MUTANT_RECORD_CASES) {
  test(`mutantRecord returns status, ledger and mutator for ${row.name}`, () => {
    // Arrange
    const input = mutant(row.status, 3, {
      replacement: row.replacement ?? "false",
    });

    // Act
    const record = mutantRecord({
      file: "scripts/core/a.mts",
      mutant: input,
    });

    // Assert
    assert.deepEqual(record, row.expected);
  });
}

test("summariseMutation scores zero for an empty report", () => {
  // Arrange
  const input: MutationReport = { files: {} };

  // Act
  const summary = summariseMutation({ report: input, lcov: "" });

  // Assert
  assert.deepEqual(summary.totals, {
    mutants: 0,
    killed: 0,
    survived: 0,
    timeout: 0,
    noCoverage: 0,
  });
  assert.equal(summary.timeoutFanOut, null);
  assert.match(summary.console[0] ?? "", /strict=0\.00%/u);
});

test("summariseMutation scores covered zero when no mutants are covered", () => {
  // Arrange
  const input: MutationReport = {
    files: {
      "scripts/core/a.mts": { mutants: [mutant("NoCoverage", 1)] },
    },
  };

  // Act
  const summary = summariseMutation({ report: input, lcov: "" });

  // Assert
  assert.equal(summary.rows[0]?.coveredScore, "0.00");
});

test("summariseMutation sorts equal survivor counts by file", () => {
  // Arrange
  const input: MutationReport = {
    files: {
      "scripts/core/b.mts": { mutants: [mutant("Survived", 1)] },
      "scripts/core/a.mts": { mutants: [mutant("Survived", 1)] },
    },
  };

  // Act
  const summary = summariseMutation({ report: input, lcov: "" });

  // Assert
  assert.deepEqual(
    summary.rows.map((row) => row.file),
    ["scripts/core/a.mts", "scripts/core/b.mts"],
  );
});

test("summariseMutation sorts mutator families by name when counts are equal", () => {
  // Arrange
  const input: MutationReport = {
    files: {
      "scripts/core/a.mts": {
        mutants: [
          mutant("Survived", 1, {
            mutatorName: "ConditionalExpression",
          }),
          mutant("Survived", 2, { mutatorName: "BooleanLiteral" }),
        ],
      },
    },
  };

  // Act
  const summary = summariseMutation({ report: input, lcov: "" });

  // Assert
  assert.ok(
    summary.console.includes(
      "survivors by mutator: BooleanLiteral:1 ConditionalExpression:1",
    ),
  );
});

test("summariseMutation sorts mutator families by count when counts differ", () => {
  // Arrange
  const input: MutationReport = {
    files: {
      "scripts/core/a.mts": {
        mutants: [
          mutant("Survived", 1, {
            mutatorName: "ConditionalExpression",
          }),
          mutant("Survived", 2, {
            mutatorName: "ConditionalExpression",
          }),
          mutant("Survived", 3, { mutatorName: "BooleanLiteral" }),
        ],
      },
    },
  };

  // Act
  const summary = summariseMutation({ report: input, lcov: "" });

  // Assert
  assert.ok(
    summary.console.includes(
      "survivors by mutator: ConditionalExpression:2 BooleanLiteral:1",
    ),
  );
});

test("summariseMutation merges status and mutator counts across files", () => {
  // Arrange
  const input: MutationReport = {
    files: {
      "scripts/core/a.mts": {
        mutants: [
          mutant("Killed", 1),
          mutant("Survived", 2, {
            mutatorName: "ConditionalExpression",
          }),
        ],
      },
      "scripts/core/b.mts": {
        mutants: [
          mutant("Killed", 3),
          mutant("Survived", 4, {
            mutatorName: "ConditionalExpression",
          }),
          mutant("Survived", 5, { mutatorName: "BooleanLiteral" }),
        ],
      },
    },
  };

  // Act
  const summary = summariseMutation({ report: input, lcov: "" });

  // Assert
  assert.deepEqual(summary.mutantsByStatus, { Killed: 2, Survived: 3 });
  assert.deepEqual(summary.survivorsByMutator, {
    ConditionalExpression: 2,
    BooleanLiteral: 1,
  });
  assert.ok(summary.console.includes('statuses: {"Killed":2,"Survived":3}'));
});

test("summariseMutation ignores an empty test-file entry", () => {
  // Arrange
  const input: MutationReport = {
    files: {
      "scripts/core/a.mts": { mutants: [mutant("Killed", 1)] },
    },
    testFiles: {
      "tests/empty.test.mts": {},
      "tests/no-tests.test.mts": { tests: [] },
    },
  };

  // Act
  const summary = summariseMutation({ report: input, lcov: "" });

  // Assert
  assert.deepEqual(summary.notCoveringTests, []);
});

test("summariseMutation reports NotCovering for undefined ids and uncovered tests", () => {
  // Arrange
  const input: MutationReport = {
    files: {
      "scripts/core/a.mts": {
        mutants: [
          mutant("Killed", 1, { coveredBy: ["1"] }),
          mutant("Survived", 2, { coveredBy: ["2"] }),
        ],
      },
    },
    testFiles: {
      "tests/a.test.mts": {
        tests: [
          { id: "1", name: "a" },
          { id: "4", name: "a second test" },
        ],
      },
      "tests/b.test.mts": {
        tests: [{ id: "2", name: "b" }, { name: "no id" }],
      },
      "tests/c.test.mts": { tests: [{ id: "3", name: "c" }] },
      "tests/d.test.mts": { tests: [{ name: "no id" }] },
    },
  };

  // Act
  const summary = summariseMutation({ report: input, lcov: "" });

  // Assert
  assert.deepEqual(summary.notCoveringTests, [
    "tests/c.test.mts",
    "tests/d.test.mts",
  ]);
  assert.match(
    summary.markdown,
    /Tests covering no mutants \(NotCovering\): \*\*2\*\* — `tests\/c\.test\.mts`, `tests\/d\.test\.mts`\./u,
  );
  assert.ok(
    summary.console.some(
      (line) => line === "notCoveringTests=tests/c.test.mts,tests/d.test.mts",
    ),
  );
});

test("summariseMutation reports timeout coveredBy median, p90 and max", () => {
  // Arrange
  const input: MutationReport = {
    files: {
      "scripts/core/a.mts": {
        mutants: [
          mutant("Timeout", 1, { coveredBy: ["1"] }),
          mutant("Timeout", 2, { coveredBy: ["1", "2"] }),
          mutant("Timeout", 3, { coveredBy: ["1", "2", "3"] }),
          mutant("Timeout", 4, {
            coveredBy: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
          }),
        ],
      },
    },
  };

  // Act
  const summary = summariseMutation({ report: input, lcov: "" });

  // Assert
  assert.deepEqual(summary.timeoutFanOut, {
    count: 4,
    median: 2.5,
    p90: 10,
    max: 10,
  });
  assert.match(
    summary.markdown,
    /Timeout coveredBy fan-out: median \*\*2\.5\*\*, p90 \*\*10\*\*, max 10 \(n=4\)/u,
  );
  assert.ok(
    summary.console.some((line) =>
      line.includes("timeoutFanOut=median=2.5 p90=10 max=10 n=4"),
    ),
  );
});

test("summariseMutation renders dry-run net time in markdown and console", () => {
  // Arrange
  const input: MutationReport = {
    files: {
      "scripts/core/a.mts": { mutants: [mutant("Killed", 1)] },
    },
  };

  // Act
  const summary = summariseMutation({
    report: input,
    lcov: "",
    dryRunNetMs: 1234,
  });

  // Assert
  assert.match(summary.markdown, /Dry-run net: 1234 ms/u);
  assert.equal(summary.console[1], "dryRunNetMs=1234");
});

test("summariseMutation counts kills separately from timeouts for strict kills", () => {
  // Arrange
  const input: MutationReport = {
    files: {
      "scripts/core/a.mts": {
        mutants: [
          mutant("Killed", 1),
          mutant("Killed", 2),
          mutant("Timeout", 3),
          mutant("Timeout", 4),
        ],
      },
    },
  };

  // Act
  const summary = summariseMutation({ report: input, lcov: "" });

  // Assert
  assert.match(
    summary.markdown,
    /Strict kills \(timeouts excluded\): \*\*50\.00%\*\*/u,
  );
  assert.match(summary.markdown, /\*\*100\.00%\*\*/u);
  assert.match(summary.console[0] ?? "", /strict=50\.00%/u);
});

test("summariseMutation counts survivor lines without covered lines for uncovered survivors", () => {
  // Arrange
  const input: MutationReport = {
    files: {
      "scripts/core/noisy.mts": {
        mutants: [
          mutant("Survived", 3),
          mutant("Survived", 4),
          mutant("NoCoverage", 5),
        ],
      },
    },
  };
  const lcov = [
    "SF:scripts/core/noisy.mts",
    "DA:3,1",
    "DA:4,0",
    "end_of_record",
  ].join("\n");

  // Act
  const summary = summariseMutation({ report: input, lcov });

  // Assert
  assert.equal(summary.rows[0]?.survivorLines, 2);
  assert.equal(summary.rows[0]?.coveredSurvivorLines, 1);
});

test("summariseMutation includes only Survived and NoCoverage in the survivor ledger", () => {
  // Arrange
  const input: MutationReport = {
    files: {
      "scripts/core/a.mts": {
        mutants: [
          mutant("Survived", 3, { replacement: 'a "b"' }),
          mutant("NoCoverage", 4),
          mutant("Killed", 5),
        ],
      },
    },
  };

  // Act
  const summary = summariseMutation({ report: input, lcov: "" });

  // Assert
  assert.match(
    summary.ledger,
    /^file,line,column,status,mutator,replacement$/mu,
  );
  assert.match(summary.ledger, /scripts\/core\/a\.mts,3,1,Survived,/u);
  assert.match(summary.ledger, /scripts\/core\/a\.mts,4,1,NoCoverage,/u);
  assert.match(summary.ledger, /"a ""b"""/u);
  assert.doesNotMatch(summary.ledger, /Killed/u);
});

test("summariseMutation counts a RuntimeError as an error without scoring it", () => {
  // Arrange
  const input: MutationReport = {
    files: {
      "scripts/core/a.mts": {
        mutants: [mutant("Killed", 1), mutant("RuntimeError", 2)],
      },
    },
  };

  // Act
  const summary = summariseMutation({ report: input, lcov: "" });

  // Assert
  assert.deepEqual(summary.rows[0], {
    file: "scripts/core/a.mts",
    mutants: 2,
    killed: 1,
    survived: 0,
    timeout: 0,
    noCoverage: 0,
    survivorLines: 0,
    coveredSurvivorLines: 0,
    score: "100.00",
    coveredScore: "100.00",
  });
});

test("summariseMutation counts timeout fan-out as zero without coveredBy", () => {
  // Arrange
  const input: MutationReport = {
    files: {
      "scripts/core/a.mts": {
        mutants: [
          {
            mutatorName: "ConditionalExpression",
            replacement: "false",
            status: "Timeout",
            location: { start: { line: 2, column: 1 } },
          },
        ],
      },
    },
  };

  // Act
  const summary = summariseMutation({ report: input, lcov: "" });

  // Assert
  assert.deepEqual(summary.timeoutFanOut, {
    count: 1,
    median: 0,
    p90: 0,
    max: 0,
  });
});

test("summariseMutation renders exact markdown tables and console summary lines", () => {
  // Arrange
  const input: MutationReport = {
    files: {
      "scripts/core/b.mts": {
        mutants: [
          mutant("Killed", 1),
          mutant("Survived", 2),
          mutant("NoCoverage", 3),
        ],
      },
      "scripts/core/a.mts": {
        mutants: [mutant("Timeout", 2, { coveredBy: ["1", "2"] })],
      },
    },
    testFiles: {
      "tests/a.test.mts": {
        tests: [
          { id: "1", name: "a" },
          { id: "2", name: "a second" },
        ],
      },
      "tests/c.test.mts": { tests: [{ id: "9", name: "c" }] },
      "tests/empty.test.mts": { tests: [] },
    },
  };
  const lcov = ["SF:scripts/core/b.mts", "DA:2,1", "end_of_record", ""].join(
    "\n",
  );

  // Act
  const summary = summariseMutation({
    report: input,
    lcov,
    dryRunNetMs: 1234,
  });

  // Assert
  assert.equal(
    summary.markdown,
    [
      "Dry-run net: 1234 ms (the timeout comparison input).",
      "",
      "| Module | Mutants | Killed | Survived | Timeout | No cov | Score | Covered | Survivor lines | Covered survivor lines |",
      "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
      "| `scripts/core/b.mts` | 3 | 1 | 1 | 0 | 1 | 33.33% | 50.00% | 1 | 1 |",
      "| `scripts/core/a.mts` | 1 | 0 | 0 | 1 | 0 | 100.00% | 100.00% | 0 | 0 |",
      "| **All** | **4** | **1** | **1** | **1** | **1** | **50.00%** | **66.67%** | **—** | **—** |",
      "",
      "Strict kills (timeouts excluded): **25.00%** (killed/valid).",
      "Timeout coveredBy fan-out: median **2**, p90 **2**, max 2 (n=1).",
      "Tests covering no mutants (NotCovering): **1** — `tests/c.test.mts`.",
      "",
    ].join("\n"),
  );
  assert.deepEqual(summary.console, [
    "total=4 killed=1 survived=1 timeout=1 noCoverage=1 strict=25.00%",
    "dryRunNetMs=1234",
    "timeoutFanOut=median=2 p90=2 max=2 n=1",
    "notCoveringTests=tests/c.test.mts",
    'statuses: {"Killed":1,"Survived":1,"NoCoverage":1,"Timeout":1}',
    "top modules by survivors:",
    "     1  33.33% scripts/core/b.mts",
    "     0 100.00% scripts/core/a.mts",
    "survivors by mutator: ConditionalExpression:1",
  ]);
});

test("parseSurvivorsCsv reads header-led rows and skips malformed and blank lines", () => {
  // Arrange
  const csv = [
    "file,line,column,status,mutator,replacement",
    'lib/a.mts,10,5,Survived,ConditionalExpression,"false"',
    "",
    "lib/short.mts,1,2",
    'lib/b.mts,3,1,NoCoverage,ArithmeticOperator,"a, b"',
    "",
  ].join("\n");

  // Act
  const rows = parseSurvivorsCsv(csv);

  // Assert
  assert.deepEqual(rows, [
    {
      file: "lib/a.mts",
      line: 10,
      column: 5,
      status: "Survived",
      mutator: "ConditionalExpression",
      replacement: "false",
    },
    {
      file: "lib/b.mts",
      line: 3,
      column: 1,
      status: "NoCoverage",
      mutator: "ArithmeticOperator",
      replacement: "a, b",
    },
  ]);
});

test("parseSurvivorsCsv unescapes doubled quotes and CRLF line endings", () => {
  // Arrange
  const csv =
    'file,line,column,status,mutator,replacement\r\nlib/a.mts,1,1,Survived,StringLiteral,"""a"""\r\n';

  // Act
  const rows = parseSurvivorsCsv(csv);

  // Assert
  assert.equal(rows[0]?.replacement, '"a"');
});

test("survivorKey ignores line and column movement", () => {
  // Act & Assert
  assert.equal(
    survivorKey(survivor({ line: 10, column: 5 })),
    survivorKey(survivor({ line: 99, column: 1 })),
  );
});

test("compareSurvivors keeps a moved survivor unchanged", () => {
  // Arrange
  const before = [survivor({ line: 10, column: 5 })];
  const after = [survivor({ line: 42, column: 2 })];

  // Act
  const diff = compareSurvivors(before, after);

  // Assert
  assert.deepEqual(diff, { added: [], removed: [], unchanged: 1 });
});

test("compareSurvivors treats a changed replacement as one removal and one addition", () => {
  // Arrange
  const before = [survivor({ replacement: "false" })];
  const after = [survivor({ replacement: "true" })];

  // Act
  const diff = compareSurvivors(before, after);

  // Assert
  assert.equal(diff.added.length, 1);
  assert.equal(diff.added[0]?.replacement, "true");
  assert.equal(diff.removed.length, 1);
  assert.equal(diff.removed[0]?.replacement, "false");
  assert.equal(diff.unchanged, 0);
});

test("compareSurvivors treats a different mutator at the same site as its own identity", () => {
  // Arrange
  const before = [survivor({ mutator: "ConditionalExpression" })];
  const after = [survivor({ mutator: "StringLiteral" })];

  // Act
  const diff = compareSurvivors(before, after);

  // Assert
  assert.equal(diff.added.length, 1);
  assert.equal(diff.removed.length, 1);
});

test("compareSurvivors counts duplicate survivors by multiplicity", () => {
  // Arrange
  const before = [survivor({ line: 1 }), survivor({ line: 2 })];

  // Act
  const diff = compareSurvivors(before, [survivor({ line: 3 })]);

  // Assert
  assert.equal(diff.unchanged, 1);
  assert.equal(diff.removed.length, 1);
});

test("compareMutationReports renders a survivor-to-timeout conversion without churn", () => {
  // Arrange
  const before: MutationReport = {
    files: { "lib/a.mts": { mutants: [mutant("Survived", 10)] } },
  };
  const after: MutationReport = {
    files: { "lib/a.mts": { mutants: [mutant("Timeout", 10)] } },
  };

  // Act
  const report = compareReport(compareMutationReports(before, after));

  // Assert
  assert.deepEqual(report.totals, {
    added: 0,
    removed: 0,
    unchanged: 0,
    converted: 1,
  });
  assert.match(report.markdown, /Survived → Timeout/u);
  assert.match(report.console[1] ?? "", /~1 lib\/a\.mts/u);
});

test("compareMutationReports renders a timeout-to-survivor conversion", () => {
  // Arrange
  const before: MutationReport = {
    files: { "lib/a.mts": { mutants: [mutant("Timeout", 10)] } },
  };
  const after: MutationReport = {
    files: { "lib/a.mts": { mutants: [mutant("Survived", 10)] } },
  };

  // Act
  const report = compareReport(compareMutationReports(before, after));

  // Assert
  assert.equal(report.totals.converted, 1);
  assert.match(report.markdown, /Timeout → Survived/u);
});

test("compareMutationReports converts duplicate timeouts back to survivors", () => {
  // Arrange
  const before: MutationReport = {
    files: {
      "lib/a.mts": {
        mutants: [mutant("Survived", 10), mutant("Survived", 11)],
      },
    },
  };
  const after: MutationReport = {
    files: {
      "lib/a.mts": {
        mutants: [mutant("Timeout", 10), mutant("Timeout", 11)],
      },
    },
  };

  // Act
  const diff = compareMutationReports(before, after);

  // Assert
  assert.deepEqual(diff.added, []);
  assert.deepEqual(diff.removed, []);
  assert.equal(diff.conversions.length, 2);
});

test("compareMutationReports keeps a new survivor as an addition", () => {
  // Arrange
  const before: MutationReport = { files: {} };
  const after: MutationReport = {
    files: { "lib/a.mts": { mutants: [mutant("Survived", 10)] } },
  };

  // Act
  const diff = compareMutationReports(before, after);

  // Assert
  assert.equal(diff.added.length, 1);
  assert.deepEqual(diff.conversions, []);
});

test("compareMutationReports keeps a genuine kill as a removal", () => {
  // Arrange
  const before: MutationReport = {
    files: { "lib/a.mts": { mutants: [mutant("Survived", 10)] } },
  };
  const after: MutationReport = {
    files: { "lib/a.mts": { mutants: [mutant("Killed", 10)] } },
  };

  // Act
  const diff = compareMutationReports(before, after);

  // Assert
  assert.equal(diff.removed.length, 1);
  assert.deepEqual(diff.conversions, []);
});

test("compareReport groups churn by module and keeps moved rows neutral", () => {
  // Arrange
  const moved = survivor({ line: 10 });
  const diff = compareSurvivors(
    [moved],
    [survivor({ line: 20 }), survivor({ replacement: "true" })],
  );

  // Act
  const report = compareReport(diff);

  // Assert
  assert.deepEqual(report.rows, [
    { file: "lib/a.mts", added: 1, removed: 0, converted: 0 },
  ]);
  assert.equal(report.totals.unchanged, 1);
});

test("compareReport counts two added survivors in one module and orders by churn", () => {
  // Arrange
  const added = [
    survivor({ file: "lib/b.mts" }),
    survivor({ file: "lib/b.mts", replacement: "true" }),
    survivor({ file: "lib/a.mts" }),
  ];
  const removed = [survivor({ file: "lib/c.mts" })];

  // Act
  const report = compareReport({
    added,
    removed,
    unchanged: 0,
  });

  // Assert
  assert.deepEqual(report.rows, [
    { file: "lib/b.mts", added: 2, removed: 0, converted: 0 },
    { file: "lib/a.mts", added: 1, removed: 0, converted: 0 },
    { file: "lib/c.mts", added: 0, removed: 1, converted: 0 },
  ]);
  assert.equal(report.totals.added, 3);
});

test("compareReport renders converted lines and escapes newlines in replacements", () => {
  // Arrange
  const diff = {
    added: [],
    removed: [],
    unchanged: 0,
    conversions: [
      {
        file: "lib/a.mts",
        line: 10,
        column: 1,
        mutator: "StringLiteral",
        replacement: "a\nb",
        from: "Survived",
        to: "Timeout",
      },
    ],
  };

  // Act
  const report = compareReport(diff);

  // Assert
  assert.match(report.markdown, /## Conversions/u);
  assert.match(report.markdown, /`a\\nb`/u);
  assert.match(report.console[0] ?? "", /converted=1/u);
});

// Why not use property here: the three codepoint comparison outcomes are a fixed ordering boundary, not a law over generated strings.
for (const row of [
  { left: "a", right: "b", expected: -1 },
  { left: "b", right: "a", expected: 1 },
  { left: "a", right: "a", expected: 0 },
]) {
  test(`codepointOrder returns ${row.expected} for ${row.left} against ${row.right}`, () => {
    // Act & Assert
    assert.equal(codepointOrder(row.left, row.right), row.expected);
  });
}

test("renderMutationBaseline omits the script section for dotnet-only reports", () => {
  // Arrange
  const reports: MutationBaselineReports = {
    dotnet: [
      {
        name: "Core",
        report: report({ "src/Core/Greeter.cs": statusMutants("Killed") }),
      },
    ],
  };

  // Act
  const markdown = renderMutationBaseline(reports);

  // Assert
  assert.match(markdown, /## \.NET audit/u);
  assert.doesNotMatch(markdown, /## Script audit/u);
});

test("renderMutationBaseline omits the dotnet section for script-only reports", () => {
  // Arrange
  const reports: MutationBaselineReports = {
    scripts: report({ "src/core/a.mts": statusMutants("Killed") }),
  };

  // Act
  const markdown = renderMutationBaseline(reports);

  // Assert
  assert.doesNotMatch(markdown, /## \.NET audit/u);
  assert.match(markdown, /## Script audit/u);
});

test("renderMutationBaseline groups shallow paths by directory", () => {
  // Arrange
  const reports: MutationBaselineReports = {
    scripts: report({
      "src/index.ts": statusMutants("Killed"),
      "src/core/a.mts": statusMutants("Killed"),
      "root.mts": statusMutants("Killed"),
    }),
  };

  // Act
  const markdown = renderMutationBaseline(reports);

  // Assert
  assert.deepEqual(
    markdown
      .split("\n")
      .filter((line) => line.startsWith("| `"))
      .map((line) => line.match(/^\| `([^`]+)`/u)?.[1]),
    [".", "root.mts", "src", "index.ts", "src/core", "a.mts"],
  );
});
