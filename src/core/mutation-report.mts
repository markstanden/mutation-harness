// core/mutation-report.mts — pure report parsing, summary, baseline and compare
// rendering. No filesystem, no Stryker: report data and text in, data out.

/** One Stryker mutant, narrowed to the fields the audit reads. */
export interface Mutant {
  /** Stryker's mutator name, e.g. `ConditionalExpression`. */
  mutatorName: string;
  /** The replacement text the mutant applies. */
  replacement: string;
  /** `Killed`, `Survived`, `Timeout`, `NoCoverage` or a runtime status. */
  status: string;
  /** Test ids Stryker reports as reaching this mutant, when present. */
  coveredBy?: readonly string[];
  /** The mutant's source location. */
  location: { start: { line: number; column: number } };
}

/** One test Stryker reports inside a test file. */
export interface MutationTest {
  /** Stable test id referenced by `coveredBy`. */
  readonly id?: string;
  /** Test name for display. */
  readonly name?: string;
}

/** One test file in a Stryker JSON report. */
export interface MutationTestFile {
  /** Tests Stryker executed from this file. */
  readonly tests?: readonly MutationTest[];
}

/** One source file entry from a Stryker JSON report. */
export interface MutationReportFile {
  /** Mutants generated for the file. */
  readonly mutants: readonly Mutant[];
}

/** Minimal Stryker JSON report shape shared by the .NET and script audits. */
export interface MutationReport {
  /** Mutants grouped by source file path. */
  readonly files: Readonly<Record<string, MutationReportFile>>;
  /** Test files Stryker executed, keyed by repo-relative path. */
  readonly testFiles?: Readonly<Record<string, MutationTestFile>>;
}

/** Counts and score derived from a .NET Stryker report. */
export interface DotNetMutationSummary {
  /** Total mutants generated. */
  readonly created: number;
  /** Mutants skipped as ignored. */
  readonly ignored: number;
  /** Mutants actually tested. */
  readonly tested: number;
  /** Killed mutants. */
  readonly killed: number;
  /** Survived mutants. */
  readonly survived: number;
  /** Timed-out mutants. */
  readonly timeout: number;
  /** Mutants never covered by a test. */
  readonly noCoverage: number;
  /** Mutants that errored, or had any other non-result status. */
  readonly errors: number;
  /** Percentage score with two decimal places. */
  readonly score: string;
}

/** One named .NET mutation report. */
export interface NamedMutationReport {
  /** Target label as declared in the consumer config. */
  readonly name: string;
  /** Parsed Stryker.NET report for the target. */
  readonly report: MutationReport;
}

/** Reports fed into the baseline renderer. */
export interface MutationBaselineReports {
  /** .NET target reports in audit order. */
  readonly dotnet?: readonly NamedMutationReport[];
  /** Optional StrykerJS report. */
  readonly scripts?: MutationReport;
}

/** Optional inputs for the richer script baseline. */
export interface MutationBaselineOptions {
  /** Fresh lcov report used for covered-survivor line counts. */
  readonly lcov?: string;
  /** The dry run's net time in milliseconds. */
  readonly dryRunNetMs?: number | null;
}

/** Timeout-mutant `coveredBy` fan-out statistics. */
export interface FanOut {
  /** Number of timeout mutants measured. */
  count: number;
  /** Median number of covering test files. */
  median: number;
  /** Nearest-rank 90th percentile of covering test files. */
  p90: number;
  /** Largest covering test-file count. */
  max: number;
}

/** One mutant that changed between a survivor and a timeout. */
export interface MutantConversion {
  /** Repo-relative source file. */
  file: string;
  /** 1-based source line. */
  line: number;
  /** 1-based source column. */
  column: number;
  /** Stryker mutator name. */
  mutator: string;
  /** The replacement text, unescaped. */
  replacement: string;
  /** Status before the change. */
  from: string;
  /** Status after the change. */
  to: string;
}

/** One survivor ledger row, as the summary writes it. */
export interface Survivor {
  /** Repo-relative source file. */
  file: string;
  /** 1-based source line. */
  line: number;
  /** 1-based source column. */
  column: number;
  /** `Survived` or `NoCoverage`. */
  status: string;
  /** Stryker mutator name. */
  mutator: string;
  /** The replacement text, unescaped. */
  replacement: string;
}

/** What two survivor ledgers say about one audit against another. */
export interface SurvivorDiff {
  /** In the after ledger, absent from the before ledger. */
  added: Survivor[];
  /** In the before ledger, absent from the after ledger. */
  removed: Survivor[];
  /** Rows present in both, by file + mutator + replacement. */
  unchanged: number;
}

/** A report comparison: survivor churn plus timeout conversions. */
export interface ReportDiff extends SurvivorDiff {
  /** Survivor/timeout status conversions, not removals or additions. */
  conversions: MutantConversion[];
}

/** One module's share of the audit. */
export interface ModuleRow {
  /** Repo-relative source file. */
  file: string;
  /** Total mutants in the module. */
  mutants: number;
  /** Mutants a test killed. */
  killed: number;
  /** Mutants every test let through. */
  survived: number;
  /** Mutants that exhausted the timeout budget. */
  timeout: number;
  /** Mutants no selected test reached. */
  noCoverage: number;
  /** Distinct lines carrying a survivor. */
  survivorLines: number;
  /** Survivor lines marked hit in the coverage report. */
  coveredSurvivorLines: number;
  /** Stryker's percentage over valid mutants, timeouts counted as killed, two decimals. */
  score: string;
  /** The percentage over covered mutants only, two decimals. */
  coveredScore: string;
}

/** One audit's totals and the artefacts derived from them. */
export interface MutationSummary {
  /** Per-module rows, most survivors first. */
  rows: ModuleRow[];
  /** Whole-audit counts. */
  totals: {
    mutants: number;
    killed: number;
    survived: number;
    timeout: number;
    noCoverage: number;
  };
  /** Mutant counts by status. */
  mutantsByStatus: Record<string, number>;
  /** Survived-mutant counts by mutator name, descending. */
  survivorsByMutator: Record<string, number>;
  /** Test files that passed but cover no mutant. */
  notCoveringTests: string[];
  /** Timeout mutants' `coveredBy` fan-out, or null when none timed out. */
  timeoutFanOut: FanOut | null;
  /** The survivor/no-coverage ledger, header included, as CSV. */
  ledger: string;
  /** The module table as markdown. */
  markdown: string;
  /** The console report, one line per entry. */
  console: string[];
}

/** One module's churn between two ledgers. */
export interface CompareRow {
  /** Repo-relative source file. */
  file: string;
  /** Survivors in the after ledger, absent from the before ledger. */
  added: number;
  /** Survivors in the before ledger, absent from the after ledger. */
  removed: number;
  /** Survivor/timeout conversions in this module. */
  converted: number;
}

/** The compare report, grouped by module and ready to print. */
export interface CompareReport {
  /** Per-module churn, largest total churn first. */
  rows: CompareRow[];
  /** The whole-diff totals. */
  totals: {
    added: number;
    removed: number;
    unchanged: number;
    converted: number;
  };
  /** The comparison as markdown. */
  markdown: string;
  /** The comparison as console lines. */
  console: string[];
}

interface ModuleRowIdentity {
  readonly path: string;
  readonly group: string;
  readonly name: string;
}

/** Codepoint order; never `localeCompare`, whose answer depends on the host. */
export function codepointOrder(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

/** A percentage rounded to two decimals; zero when the denominator is zero. */
function percent(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : (numerator / denominator) * 100;
}

/** A CSV field with quotes doubled and a newline rendered literally. */
function csvField(value: string): string {
  return value
    .replaceAll('"', '""')
    .replaceAll("\r\n", String.raw`\n`)
    .replaceAll("\n", String.raw`\n`);
}

/**
 * Line hits per source file, parsed from an lcov report.
 *
 * A repeated record for one file keeps the larger hit count.
 *
 * @param lcov The report's bytes.
 * @returns One hit map per `SF:` record, keyed by the report's path.
 */
export function lineHitsFromLcov(
  lcov: string,
): Map<string, Map<number, number>> {
  const hits = new Map<string, Map<number, number>>();
  let current: Map<number, number> | null = null;
  for (const line of lcov.split("\n")) {
    const sf = /^SF:(.+)$/u.exec(line);
    if (sf !== null) {
      current = hits.get(sf[1]!) ?? new Map();
      hits.set(sf[1]!, current);
      continue;
    }
    if (line === "end_of_record") {
      current = null;
      continue;
    }
    const da = /^DA:(\d+),(\d+)/u.exec(line);
    if (da !== null && current !== null) {
      const number = Number(da[1]);
      current.set(number, Math.max(current.get(number) ?? 0, Number(da[2])));
    }
  }
  return hits;
}

/** One module's row from its mutants and line hits. */
function moduleRow(
  file: string,
  mutants: readonly Mutant[],
  fileHits: ReadonlyMap<number, number>,
): ModuleRow {
  const count = (status: string) =>
    mutants.filter((mutant) => mutant.status === status).length;
  const killed = count("Killed");
  const timeout = count("Timeout");
  const survived = count("Survived");
  const noCoverage = count("NoCoverage");
  const valid = killed + timeout + survived + noCoverage;
  const survivorLines = new Set(
    mutants
      .filter((mutant) => mutant.status === "Survived")
      .map((mutant) => mutant.location.start.line),
  );
  const coveredSurvivorLines = [...survivorLines].filter(
    (line) => (fileHits.get(line) ?? 0) > 0,
  ).length;
  return {
    file,
    mutants: mutants.length,
    killed,
    survived,
    timeout,
    noCoverage,
    survivorLines: survivorLines.size,
    coveredSurvivorLines,
    score: percent(killed + timeout, valid).toFixed(2),
    coveredScore: percent(
      killed + timeout,
      killed + timeout + survived,
    ).toFixed(2),
  };
}

/** Median and nearest-rank p90/max for a list of fan-out counts. */
function fanOutOf(values: readonly number[]): FanOut | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? (sorted[middle - 1]! + sorted[middle]!) / 2
      : sorted[middle]!;
  const p90Index = Math.max(0, Math.ceil(sorted.length * 0.9) - 1);
  return {
    count: sorted.length,
    median,
    p90: sorted[p90Index]!,
    max: sorted.at(-1)!,
  };
}

/** Every test id Stryker reports as covering at least one mutant. */
function coveredTestIds(report: MutationReport): Set<string> {
  const covered = new Set<string>();
  for (const data of Object.values(report.files)) {
    for (const mutant of data.mutants) {
      for (const id of mutant.coveredBy ?? []) {
        covered.add(id);
      }
    }
  }
  return covered;
}

/** Test files Stryker executed that cover no mutated file. */
function findNotCoveringTests(report: MutationReport): string[] {
  const covered = coveredTestIds(report);
  return Object.entries(report.testFiles ?? {})
    .filter(([, data]) => {
      const tests = data.tests ?? [];
      return (
        tests.length > 0 &&
        tests.every((test) => test.id === undefined || !covered.has(test.id))
      );
    })
    .map(([file]) => file)
    .sort(codepointOrder);
}

/** The per-module table and totals row as markdown. */
function moduleTableMarkdown(rows: readonly ModuleRow[]): string[] {
  const sum = (key: keyof ModuleRow) =>
    rows.reduce((acc, row) => acc + Number(row[key]), 0);
  const total = sum("mutants");
  const killed = sum("killed");
  const survived = sum("survived");
  const timeout = sum("timeout");
  const noCoverage = sum("noCoverage");
  const valid = killed + timeout + survived + noCoverage;
  const totalScore = percent(killed + timeout, valid);
  const coveredScore = percent(killed + timeout, killed + timeout + survived);
  const lines = [
    "| Module | Mutants | Killed | Survived | Timeout | No cov | Score | Covered | Survivor lines | Covered survivor lines |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const row of rows) {
    lines.push(
      `| \`${row.file}\` | ${row.mutants} | ${row.killed} | ${row.survived} | ${row.timeout} | ${row.noCoverage} | ${row.score}% | ${row.coveredScore}% | ${row.survivorLines} | ${row.coveredSurvivorLines} |`,
    );
  }
  lines.push(
    `| **All** | **${total}** | **${killed}** | **${survived}** | **${timeout}** | **${noCoverage}** | **${totalScore.toFixed(2)}%** | **${coveredScore.toFixed(2)}%** | **—** | **—** |`,
  );
  return lines;
}

/** The module table as markdown. */
function summaryMarkdown(
  rows: readonly ModuleRow[],
  dryRunNetMs: number | null,
  notCoveringTests: readonly string[],
  timeoutFanOut: FanOut | null,
): string {
  const sum = (key: keyof ModuleRow) =>
    rows.reduce((acc, row) => acc + Number(row[key]), 0);
  const killed = sum("killed");
  const survived = sum("survived");
  const timeout = sum("timeout");
  const noCoverage = sum("noCoverage");
  const valid = killed + survived + timeout + noCoverage;
  const strictScore = percent(killed, valid);

  const lines: string[] = [];
  if (dryRunNetMs !== null) {
    lines.push(
      `Dry-run net: ${dryRunNetMs.toFixed(0)} ms (the timeout comparison input).`,
      "",
    );
  }
  lines.push(
    ...moduleTableMarkdown(rows),
    "",
    `Strict kills (timeouts excluded): **${strictScore.toFixed(2)}%** (killed/valid).`,
  );
  if (timeoutFanOut !== null) {
    lines.push(
      `Timeout coveredBy fan-out: median **${timeoutFanOut.median}**, p90 **${timeoutFanOut.p90}**, max ${timeoutFanOut.max} (n=${timeoutFanOut.count}).`,
    );
  }
  if (notCoveringTests.length > 0) {
    const files = notCoveringTests.map((file) => `\`${file}\``).join(", ");
    lines.push(
      `Tests covering no mutants (NotCovering): **${notCoveringTests.length}** — ${files}.`,
    );
  }
  return lines.join("\n") + "\n";
}

/** The console report: totals, statuses, top modules and mutator families. */
function summaryConsole({
  rows,
  totals,
  dryRunNetMs,
  mutantsByStatus,
  survivorsByMutator,
  notCoveringTests,
  timeoutFanOut,
}: {
  rows: readonly ModuleRow[];
  totals: MutationSummary["totals"];
  dryRunNetMs: number | null;
  mutantsByStatus: Readonly<Record<string, number>>;
  survivorsByMutator: Readonly<Record<string, number>>;
  notCoveringTests: readonly string[];
  timeoutFanOut: FanOut | null;
}): string[] {
  const mutators = Object.entries(survivorsByMutator).sort(
    (left, right) => right[1] - left[1] || codepointOrder(left[0], right[0]),
  );
  const mutatorCounts = mutators
    .map(([name, count]) => `${name}:${count}`)
    .join(" ");
  const valid =
    totals.killed + totals.survived + totals.timeout + totals.noCoverage;
  const lines = [
    `total=${totals.mutants} killed=${totals.killed} survived=${totals.survived} timeout=${totals.timeout} noCoverage=${totals.noCoverage} strict=${percent(totals.killed, valid).toFixed(2)}%`,
  ];
  if (dryRunNetMs !== null) {
    lines.push(`dryRunNetMs=${dryRunNetMs.toFixed(0)}`);
  }
  if (timeoutFanOut !== null) {
    lines.push(
      `timeoutFanOut=median=${timeoutFanOut.median} p90=${timeoutFanOut.p90} max=${timeoutFanOut.max} n=${timeoutFanOut.count}`,
    );
  }
  if (notCoveringTests.length > 0) {
    lines.push(`notCoveringTests=${notCoveringTests.join(",")}`);
  }
  lines.push(
    `statuses: ${JSON.stringify(mutantsByStatus)}`,
    "top modules by survivors:",
    ...rows
      .slice(0, 12)
      .map(
        (row) =>
          `  ${String(row.survived).padStart(4)} ${row.score.padStart(6)}% ${row.file}`,
      ),
    `survivors by mutator: ${mutatorCounts}`,
  );
  return lines;
}

/** The summary contributions one mutant makes. */
export interface MutantRecord {
  /** The status whose counter increments. */
  readonly status: string;
  /** The mutator whose survivor counter increments, or null when none. */
  readonly survivorMutator: string | null;
  /** The survivor/no-coverage ledger row, or null when the mutant is not listed. */
  readonly ledgerRow: string | null;
}

/**
 * Compute one mutant's summary contributions without writing its inputs.
 *
 * @param input The source file and mutant to classify.
 * @param input.file The repo-relative source file.
 * @param input.mutant The mutant to record.
 * @returns The status key, optional survivor mutator and optional ledger row.
 */
export function mutantRecord({
  file,
  mutant,
}: {
  file: string;
  mutant: Mutant;
}): MutantRecord {
  return {
    status: mutant.status,
    survivorMutator: mutant.status === "Survived" ? mutant.mutatorName : null,
    ledgerRow:
      mutant.status === "Survived" || mutant.status === "NoCoverage"
        ? `${file},${mutant.location.start.line},${mutant.location.start.column},${mutant.status},${mutant.mutatorName},"${csvField(mutant.replacement)}"`
        : null,
  };
}

/** Per-file mutant contributions to the audit summary. */
interface FileMutantSummary {
  mutantsByStatus: Record<string, number>;
  survivorsByMutator: Record<string, number>;
  ledgerRows: string[];
  timeoutCoveredBy: number[];
}

/** Classify one file's mutants into counts, ledger rows and timeout fan-out. */
function summariseMutants({
  file,
  mutants,
}: {
  file: string;
  mutants: readonly Mutant[];
}): FileMutantSummary {
  const mutantsByStatus: Record<string, number> = {};
  const survivorsByMutator: Record<string, number> = {};
  const ledgerRows: string[] = [];
  const timeoutCoveredBy: number[] = [];
  for (const mutant of mutants) {
    if (mutant.status === "Timeout") {
      timeoutCoveredBy.push(mutant.coveredBy?.length ?? 0);
    }
    const record = mutantRecord({ file, mutant });
    mutantsByStatus[record.status] = (mutantsByStatus[record.status] ?? 0) + 1;
    if (record.survivorMutator !== null) {
      survivorsByMutator[record.survivorMutator] =
        (survivorsByMutator[record.survivorMutator] ?? 0) + 1;
    }
    if (record.ledgerRow !== null) {
      ledgerRows.push(record.ledgerRow);
    }
  }
  return {
    mutantsByStatus,
    survivorsByMutator,
    ledgerRows,
    timeoutCoveredBy,
  };
}

/**
 * Build the script audit summary from a Stryker report and a fresh lcov report.
 *
 * @param options The report data, the lcov text and the optional dry-run time.
 * @param options.report The parsed Stryker report.
 * @param options.lcov The fresh lcov report.
 * @param options.dryRunNetMs The dry run's net time, for timeout comparison.
 * @returns Rows, totals, the ledger and the rendered reports.
 */
export function summariseMutation({
  report,
  lcov,
  dryRunNetMs = null,
}: {
  report: MutationReport;
  lcov: string;
  dryRunNetMs?: number | null;
}): MutationSummary {
  const hits = lineHitsFromLcov(lcov);
  const rows: ModuleRow[] = [];
  const ledgerRows: string[] = ["file,line,column,status,mutator,replacement"];
  const mutantsByStatus: Record<string, number> = {};
  const survivorsByMutator: Record<string, number> = {};
  const timeoutCoveredBy: number[] = [];

  for (const [file, data] of Object.entries(report.files)) {
    const fileSummary = summariseMutants({
      file,
      mutants: data.mutants,
    });
    for (const [status, count] of Object.entries(fileSummary.mutantsByStatus)) {
      mutantsByStatus[status] = (mutantsByStatus[status] ?? 0) + count;
    }
    for (const [mutator, count] of Object.entries(
      fileSummary.survivorsByMutator,
    )) {
      survivorsByMutator[mutator] = (survivorsByMutator[mutator] ?? 0) + count;
    }
    ledgerRows.push(...fileSummary.ledgerRows);
    timeoutCoveredBy.push(...fileSummary.timeoutCoveredBy);
    rows.push(moduleRow(file, data.mutants, hits.get(file) ?? new Map()));
  }

  rows.sort(
    (left, right) =>
      right.survived - left.survived || codepointOrder(left.file, right.file),
  );
  const sum = (key: keyof ModuleRow) =>
    rows.reduce((acc, row) => acc + Number(row[key]), 0);
  const totals = {
    mutants: sum("mutants"),
    killed: sum("killed"),
    survived: sum("survived"),
    timeout: sum("timeout"),
    noCoverage: sum("noCoverage"),
  };

  const notCoveringTests = findNotCoveringTests(report);
  const timeoutFanOut = fanOutOf(timeoutCoveredBy);
  return {
    rows,
    totals,
    mutantsByStatus,
    survivorsByMutator,
    notCoveringTests,
    timeoutFanOut,
    ledger: ledgerRows.join("\n") + "\n",
    markdown: summaryMarkdown(
      rows,
      dryRunNetMs,
      notCoveringTests,
      timeoutFanOut,
    ),
    console: summaryConsole({
      rows,
      totals,
      dryRunNetMs,
      mutantsByStatus,
      survivorsByMutator,
      notCoveringTests,
      timeoutFanOut,
    }),
  };
}

/** Count mutant statuses and calculate a .NET Stryker score. */
function summariseDotNetMutants(
  mutants: readonly Mutant[],
): DotNetMutationSummary {
  let ignored = 0;
  let killed = 0;
  let survived = 0;
  let timeout = 0;
  let noCoverage = 0;
  let errors = 0;
  for (const mutant of mutants) {
    switch (mutant.status) {
      case "Ignored":
        ignored += 1;
        break;
      case "Killed":
        killed += 1;
        break;
      case "Survived":
        survived += 1;
        break;
      case "Timeout":
        timeout += 1;
        break;
      case "NoCoverage":
        noCoverage += 1;
        break;
      default:
        errors += 1;
    }
  }
  const created = mutants.length;
  const scored = killed + survived + timeout + noCoverage;
  const score =
    scored === 0 ? "0.00" : (((killed + timeout) / scored) * 100).toFixed(2);
  return {
    created,
    ignored,
    tested: created - ignored,
    killed,
    survived,
    timeout,
    noCoverage,
    errors,
    score,
  };
}

function summariseDotNetReport(report: MutationReport): DotNetMutationSummary {
  return summariseDotNetMutants(
    Object.values(report.files).flatMap((file) => file.mutants),
  );
}

function renderTable(
  headers: readonly string[],
  alignments: readonly ("left" | "right")[],
  rows: readonly (readonly (string | number)[])[],
): string[] {
  const textRows = rows.map((row) => row.map(String));
  const widths = headers.map((header) => header.length);
  for (const row of textRows) {
    row.forEach((cell, index) => {
      if (cell.length > (widths[index] as number)) {
        widths[index] = cell.length;
      }
    });
  }
  const formatRow = (cells: readonly string[]): string =>
    `| ${cells
      .map((cell, index) => {
        const width = widths[index] as number;
        return alignments[index] === "right"
          ? cell.padStart(width)
          : cell.padEnd(width);
      })
      .join(" | ")} |`;
  const separators = widths.map((width, index) =>
    alignments[index] === "right"
      ? `${"-".repeat(Math.max(width - 1, 1))}:`
      : "-".repeat(Math.max(width, 1)),
  );
  return [
    formatRow(headers),
    formatRow(separators),
    ...textRows.map(formatRow),
  ];
}

function summaryCells(summary: DotNetMutationSummary): string[] {
  return [
    String(summary.created),
    String(summary.ignored),
    String(summary.tested),
    String(summary.killed),
    String(summary.survived),
    String(summary.timeout),
    String(summary.noCoverage),
    String(summary.errors),
    summary.score,
  ];
}

function moduleIdentity(path: string): { group: string; name: string } {
  const segments = path.split("/");
  if (segments.length <= 1) {
    return { group: ".", name: path };
  }
  if (segments.length === 2) {
    return {
      group: segments[0] as string,
      name: segments[1] as string,
    };
  }
  return {
    group: `${segments[0] as string}/${segments[1] as string}`,
    name: segments.slice(2).join("/"),
  };
}

function aggregateRows(rows: readonly ModuleRow[]): Omit<ModuleRow, "file"> {
  const sum = (key: keyof ModuleRow) =>
    rows.reduce((acc, row) => acc + Number(row[key]), 0);
  const mutants = sum("mutants");
  const killed = sum("killed");
  const survived = sum("survived");
  const timeout = sum("timeout");
  const noCoverage = sum("noCoverage");
  const valid = killed + survived + timeout + noCoverage;
  return {
    mutants,
    killed,
    survived,
    timeout,
    noCoverage,
    survivorLines: sum("survivorLines"),
    coveredSurvivorLines: sum("coveredSurvivorLines"),
    score: percent(killed + timeout, valid).toFixed(2),
    coveredScore: percent(
      killed + timeout,
      killed + timeout + survived,
    ).toFixed(2),
  };
}

function groupedModuleTable(
  report: MutationReport,
  summary: MutationSummary,
): string[] {
  const rowByFile = new Map(summary.rows.map((row) => [row.file, row]));
  const identities: ModuleRowIdentity[] = Object.keys(report.files)
    .map((path) => ({
      path,
      ...moduleIdentity(path),
    }))
    .sort((left, right) => codepointOrder(left.path, right.path));
  const groups = [...new Set(identities.map((row) => row.group))].sort(
    codepointOrder,
  );
  const rows: string[][] = [];
  for (const group of groups) {
    const groupRows = identities
      .filter((identity) => identity.group === group)
      .map((identity) => rowByFile.get(identity.path)!);
    rows.push([`\`${group}\``, ...moduleRowCells(aggregateRows(groupRows))]);
    for (const identity of identities.filter(
      (candidate) => candidate.group === group,
    )) {
      rows.push([
        `\`${identity.name}\``,
        ...moduleRowCells(rowByFile.get(identity.path)!),
      ]);
    }
  }
  const all = aggregateRows(summary.rows);
  rows.push([
    "**All**",
    `**${all.mutants}**`,
    `**${all.killed}**`,
    `**${all.survived}**`,
    `**${all.timeout}**`,
    `**${all.noCoverage}**`,
    `**${all.score}%**`,
    `**${all.coveredScore}%**`,
    "**—**",
    "**—**",
  ]);
  return renderTable(
    [
      "Module",
      "Mutants",
      "Killed",
      "Survived",
      "Timeout",
      "No cov",
      "Score",
      "Covered",
      "Survivor lines",
      "Covered survivor lines",
    ],
    [
      "left",
      "right",
      "right",
      "right",
      "right",
      "right",
      "right",
      "right",
      "right",
      "right",
    ],
    rows,
  );
}

function moduleRowCells(row: Omit<ModuleRow, "file">): string[] {
  return [
    String(row.mutants),
    String(row.killed),
    String(row.survived),
    String(row.timeout),
    String(row.noCoverage),
    `${row.score}%`,
    `${row.coveredScore}%`,
    String(row.survivorLines),
    String(row.coveredSurvivorLines),
  ];
}

function renderDotNetSection(dotnet: readonly NamedMutationReport[]): string[] {
  if (dotnet.length === 0) {
    return [];
  }
  const dotnetRows = dotnet.map(({ name, report }) => [
    name,
    ...summaryCells(summariseDotNetReport(report)),
  ]);
  return [
    "## .NET audit",
    "",
    ...renderTable(
      [
        "Target",
        "Created",
        "Ignored",
        "Tested",
        "Killed",
        "Survived",
        "Timeout",
        "No coverage",
        "Errors",
        "Score",
      ],
      [
        "left",
        "right",
        "right",
        "right",
        "right",
        "right",
        "right",
        "right",
        "right",
        "right",
      ],
      dotnetRows,
    ),
    "",
    "Ignored mutants are skipped before the test run; errors are excluded from",
    "the score.",
    "",
  ];
}

function renderScriptSection(
  report: MutationReport,
  lcov: string,
  dryRunNetMs: number | null,
): string[] {
  const summary = summariseMutation({
    report,
    lcov,
    dryRunNetMs,
  });
  const { totals } = summary;
  const errors =
    (summary.mutantsByStatus.RuntimeError ?? 0) +
    (summary.mutantsByStatus.CompileError ?? 0);
  const valid =
    totals.killed + totals.survived + totals.timeout + totals.noCoverage;
  const totalScore = percent(totals.killed + totals.timeout, valid);
  const coveredScore = percent(
    totals.killed + totals.timeout,
    totals.killed + totals.timeout + totals.survived,
  );
  const strictScore = percent(totals.killed, valid);

  const lines = [
    "## Script audit",
    "",
    `- **Scope:** ${Object.keys(report.files).length} source files, ${totals.mutants} mutants.`,
    `- **Test selection:** ${Object.keys(report.testFiles ?? {}).length} test files.`,
    `- **Result:** ${totals.killed} killed, ${totals.survived} survived, ${totals.timeout} timeout, ${totals.noCoverage} no coverage, ${errors} errors.`,
    `- **Scores:** ${totalScore.toFixed(2)}% total, ${coveredScore.toFixed(2)}% covered, ${strictScore.toFixed(2)}% strict kills (timeouts excluded).`,
  ];
  if (dryRunNetMs !== null) {
    lines.push(
      `- **Dry-run net:** ${dryRunNetMs.toFixed(0)} ms (the timeout comparison input).`,
    );
  }
  if (summary.timeoutFanOut !== null) {
    lines.push(
      `- **Timeout fan-out:** coveredBy median ${summary.timeoutFanOut.median}, p90 ${summary.timeoutFanOut.p90}, max ${summary.timeoutFanOut.max} (n=${summary.timeoutFanOut.count}).`,
    );
  }
  if (summary.notCoveringTests.length > 0) {
    const files = summary.notCoveringTests
      .map((file) => `\`${file}\``)
      .join(", ");
    lines.push(
      `- **Not covering:** ${summary.notCoveringTests.length} — ${files}.`,
    );
  }
  lines.push(
    "",
    ...groupedModuleTable(report, summary),
    "",
    "Survivors are audit follow-up, not a gate failure; triage by survivor cluster",
    "rather than relying on the aggregate score alone.",
    "",
  );
  return lines;
}

/**
 * Render the committed mutation baseline from the generated Stryker reports.
 *
 * @param reports The optional .NET target reports and optional script report.
 * @param options The fresh lcov and dry-run time for the rich script section.
 * @returns Public-safe Markdown for `tools/mutation/BASELINE.md`.
 */
export function renderMutationBaseline(
  reports: MutationBaselineReports,
  options: MutationBaselineOptions = {},
): string {
  const dryRunNetMs = options.dryRunNetMs ?? null;
  const lines = [
    "# Mutation audit baseline",
    "",
    "Generated from the Stryker JSON reports, fresh lcov and run log under `.mutation-testing/`",
    "by the mutation-harness engine. Raw reports remain gitignored; compare",
    "later audits against these counts.",
    "",
    ...renderDotNetSection(reports.dotnet ?? []),
  ];
  if (reports.scripts !== undefined) {
    lines.push(
      ...renderScriptSection(reports.scripts, options.lcov ?? "", dryRunNetMs),
    );
  }
  return lines.join("\n");
}

/** One CSV record, RFC 4180 quoting (`""` escapes, quoted commas). */
function csvFields(line: string): string[] {
  const fields: string[] = [];
  let field = "";
  let quoted = false;
  let index = 0;
  while (index < line.length) {
    const char = line[index] as string;
    if (char === '"' && quoted && line[index + 1] === '"') {
      field += '"';
      index += 2;
      continue;
    }
    if (char === '"') {
      quoted = !quoted;
      index += 1;
      continue;
    }
    if (char === "," && !quoted) {
      fields.push(field);
      field = "";
      index += 1;
      continue;
    }
    field += char;
    index += 1;
  }
  fields.push(field);
  return fields;
}

/**
 * The ledger identity: a moved line is the same mutant, a changed one is not.
 *
 * @param survivor The ledger row to identify.
 * @returns A stable key over file, mutator and replacement.
 */
export function survivorKey(survivor: Survivor): string {
  return `${survivor.file}\u0000${survivor.mutator}\u0000${survivor.replacement}`;
}

/**
 * Parse a `survivors.csv` ledger. The header row is skipped; a malformed row
 * is skipped rather than failing the comparison.
 *
 * @param text The ledger's bytes.
 * @returns Every row with the six expected fields, in file order.
 */
export function parseSurvivorsCsv(text: string): Survivor[] {
  const rows: Survivor[] = [];
  for (const line of text.split(/\r?\n/u).slice(1)) {
    if (line.trim() === "") {
      continue;
    }
    const [file, lineNumber, column, status, mutator, replacement] =
      csvFields(line);
    if (
      file === undefined ||
      lineNumber === undefined ||
      column === undefined ||
      status === undefined ||
      mutator === undefined ||
      replacement === undefined
    ) {
      continue;
    }
    rows.push({
      file,
      line: Number(lineNumber),
      column: Number(column),
      status,
      mutator,
      replacement,
    });
  }
  return rows;
}

/** Survivors grouped by identity, in ledger order. */
function countByKey(survivors: readonly Survivor[]): Map<string, Survivor[]> {
  const groups = new Map<string, Survivor[]>();
  for (const survivor of survivors) {
    const key = survivorKey(survivor);
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [survivor]);
    } else {
      group.push(survivor);
    }
  }
  return groups;
}

/**
 * Diff two survivor ledgers by file + mutator + replacement. Line and column
 * are display only: a refactor that moves a surviving mutant has not fixed it.
 *
 * @param before The earlier ledger.
 * @param after The later ledger.
 * @returns The added, removed and unchanged counts.
 */
export function compareSurvivors(
  before: readonly Survivor[],
  after: readonly Survivor[],
): SurvivorDiff {
  const beforeCounts = countByKey(before);
  const afterCounts = countByKey(after);
  const added: Survivor[] = [];
  const removed: Survivor[] = [];
  let unchanged = 0;
  for (const [key, group] of afterCounts) {
    const prior = beforeCounts.get(key)?.length ?? 0;
    added.push(...group.slice(prior));
    unchanged += Math.min(prior, group.length);
  }
  for (const [key, group] of beforeCounts) {
    const later = afterCounts.get(key)?.length ?? 0;
    removed.push(...group.slice(later));
  }
  return { added, removed, unchanged };
}

/** The survivor ledger rows carried by one Stryker report. */
function reportSurvivors(report: MutationReport): Survivor[] {
  const rows: Survivor[] = [];
  for (const [file, data] of Object.entries(report.files)) {
    for (const mutant of data.mutants) {
      if (mutant.status === "Survived" || mutant.status === "NoCoverage") {
        rows.push({
          file,
          line: mutant.location.start.line,
          column: mutant.location.start.column,
          status: mutant.status,
          mutator: mutant.mutatorName,
          replacement: mutant.replacement,
        });
      }
    }
  }
  return rows;
}

/** Timeout mutants grouped by their survivor identity. */
function timeoutsByKey(report: MutationReport): Map<string, Mutant[]> {
  const groups = new Map<string, Mutant[]>();
  for (const [file, data] of Object.entries(report.files)) {
    for (const mutant of data.mutants) {
      if (mutant.status !== "Timeout") {
        continue;
      }
      const key = survivorKey({
        file,
        line: mutant.location.start.line,
        column: mutant.location.start.column,
        status: mutant.status,
        mutator: mutant.mutatorName,
        replacement: mutant.replacement,
      });
      const group = groups.get(key);
      if (group === undefined) {
        groups.set(key, [mutant]);
      } else {
        group.push(mutant);
      }
    }
  }
  return groups;
}

/** Build one conversion row from a survivor identity and a timeout mutant. */
function conversionRow({
  file,
  line,
  column,
  survivor,
  from,
  to,
}: {
  file: string;
  line: number;
  column: number;
  survivor: Survivor;
  from: string;
  to: string;
}): MutantConversion {
  return {
    file,
    line,
    column,
    mutator: survivor.mutator,
    replacement: survivor.replacement,
    from,
    to,
  };
}

/**
 * Compare two Stryker JSON reports. A survivor that became a timeout (or a
 * timeout that finished as a survivor) is a conversion, not a removal or new
 * survivor, because the ledger format cannot express the timeout status.
 *
 * @param before The earlier Stryker report.
 * @param after The later Stryker report.
 * @returns The survivor churn plus status conversions.
 */
export function compareMutationReports(
  before: MutationReport,
  after: MutationReport,
): ReportDiff {
  const diff = compareSurvivors(
    reportSurvivors(before),
    reportSurvivors(after),
  );
  const afterTimeouts = timeoutsByKey(after);
  const beforeTimeouts = timeoutsByKey(before);
  const conversions: MutantConversion[] = [];
  const removed = diff.removed.filter((survivor) => {
    const queue = afterTimeouts.get(survivorKey(survivor));
    const timeout = queue?.shift();
    if (timeout === undefined) {
      return true;
    }
    conversions.push(
      conversionRow({
        file: survivor.file,
        line: timeout.location.start.line,
        column: timeout.location.start.column,
        survivor,
        from: survivor.status,
        to: timeout.status,
      }),
    );
    return false;
  });
  const added = diff.added.filter((survivor) => {
    const queue = beforeTimeouts.get(survivorKey(survivor));
    const timeout = queue?.shift();
    if (timeout === undefined) {
      return true;
    }
    conversions.push(
      conversionRow({
        file: survivor.file,
        line: survivor.line,
        column: survivor.column,
        survivor,
        from: timeout.status,
        to: survivor.status,
      }),
    );
    return false;
  });
  return { added, removed, unchanged: diff.unchanged, conversions };
}

/**
 * The dry run's net time in milliseconds, from a teed Stryker log.
 *
 * @param log The run log, ANSI codes included.
 * @returns The net milliseconds, or null when the line is absent.
 */
export function parseDryRunNetMs(log: string): number | null {
  const match = /net (\d+(?:\.\d+)?) ms/u.exec(log);
  return match === null ? null : Number(match[1]);
}

/**
 * Render a survivor diff as per-module churn. A moved survivor is unchanged;
 * a changed replacement is one removal and one addition.
 *
 * @param diff The compared ledgers.
 * @returns The grouped rows, totals and rendered reports.
 */
export function compareReport(
  diff: SurvivorDiff & { conversions?: readonly MutantConversion[] },
): CompareReport {
  const conversions = diff.conversions ?? [];
  const rows = new Map<string, CompareRow>();
  const row = (file: string): CompareRow => {
    const existing = rows.get(file);
    if (existing !== undefined) {
      return existing;
    }
    const created = { file, added: 0, removed: 0, converted: 0 };
    rows.set(file, created);
    return created;
  };
  for (const survivor of diff.added) {
    row(survivor.file).added += 1;
  }
  for (const survivor of diff.removed) {
    row(survivor.file).removed += 1;
  }
  for (const conversion of conversions) {
    row(conversion.file).converted += 1;
  }
  const ordered = [...rows.values()].sort(
    (left, right) =>
      right.added +
        right.removed +
        right.converted -
        (left.added + left.removed + left.converted) ||
      codepointOrder(left.file, right.file),
  );
  const conversionLines = conversions.map((entry) => {
    const replacement = entry.replacement.replaceAll("\n", String.raw`\n`);
    return `- \`${entry.file}:${entry.line}\` ${entry.from} → ${entry.to} \`${entry.mutator}\` → \`${replacement}\``;
  });
  const markdown =
    [
      "| Module | Added | Removed | Converted |",
      "| --- | ---: | ---: | ---: |",
      ...ordered.map(
        (entry) =>
          `| \`${entry.file}\` | ${entry.added} | ${entry.removed} | ${entry.converted} |`,
      ),
      `| **All** | **${diff.added.length}** | **${diff.removed.length}** | **${conversions.length}** |`,
      "",
      `Unchanged survivors: **${diff.unchanged}**.`,
      ...(conversionLines.length > 0
        ? ["", "## Conversions", "", ...conversionLines]
        : []),
    ].join("\n") + "\n";
  return {
    rows: ordered,
    totals: {
      added: diff.added.length,
      removed: diff.removed.length,
      unchanged: diff.unchanged,
      converted: conversions.length,
    },
    markdown,
    console: [
      `added=${diff.added.length} removed=${diff.removed.length} unchanged=${diff.unchanged} converted=${conversions.length}`,
      ...ordered.map((entry) => {
        const converted = entry.converted > 0 ? ` ~${entry.converted}` : "";
        return `  +${entry.added} -${entry.removed}${converted} ${entry.file}`;
      }),
    ],
  };
}
