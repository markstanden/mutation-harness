// core/mutation-commands.mts — pure command wiring for coverage, summary,
// baseline and compare over injected effects.

import type { MutationConfig } from "./mutation-config.mts";
import {
  dotNetReportPath,
  setupArtefactDir,
  setupBaselineDir,
  setupBaselinePath,
  setupLcovPath,
  setupReportPath,
  setupRunLogPath,
  setupSummaryDir,
} from "./mutation-stryker-config.mts";
import {
  compareMutationReports,
  compareReport,
  compareSurvivors,
  parseDryRunNetMs,
  parseSurvivorsCsv,
  renderMutationBaseline,
  summariseMutation,
  type MutationReport,
  type NamedMutationReport,
} from "./mutation-report.mts";

const LCOV_PATH = "coverage/lcov.info";
const COMPARE_USAGE =
  "usage: compare <before.json|before.csv> <after.json|after.csv> [out-dir]";

/** One command result with captured output. */
export interface MutationCommandResult {
  /** Process exit status, or a non-zero fallback when the command did not start. */
  readonly status: number;
  /** Captured standard output (empty when streamed). */
  readonly stdout: string;
  /** Captured standard error (empty when streamed). */
  readonly stderr: string;
  /** Spawn failure description when the process could not start. */
  readonly error?: string;
}

/** Options for running one mutation audit child command. */
export interface MutationCommandOptions {
  /** Working directory for the command. */
  readonly cwd?: string;
  /** Environment for the command. */
  readonly env?: NodeJS.ProcessEnv;
  /** Inherit stdio so long-running output streams live. */
  readonly stream?: boolean;
}

/** Run one child command and return its status and captured output. */
export type MutationCommandRunner = (
  command: string,
  args: readonly string[],
  options?: MutationCommandOptions,
) => MutationCommandResult;

function stripTrailingSlashes(base: string): string {
  let end = base.length;
  while (end > 0 && base[end - 1] === "/") {
    end -= 1;
  }
  return base.slice(0, end);
}

/** Join one repo-relative path segment onto a base path. */
export function repoPath(base: string, segment: string): string {
  return `${stripTrailingSlashes(base)}/${segment}`;
}

/**
 * Format a failed command with its captured stderr or spawn error.
 *
 * @param label The step label or command description.
 * @param result The failed command result.
 * @returns A diagnostic message with the status and any captured detail.
 */
export function commandFailureMessage(
  label: string,
  result: MutationCommandResult,
): string {
  const lines = [`${label} failed (status ${result.status})`];
  if (result.error !== undefined && result.error.trim() !== "") {
    lines.push(`error: ${result.error.trim()}`);
  }
  if (result.stderr.trim() !== "") {
    lines.push(`stderr: ${result.stderr.trim()}`);
  }
  return `${lines.join("\n")}\n`;
}

/** File effects shared by the report commands. */
export interface ReportFileIo {
  /** Read a file as UTF-8. */
  readFile: (path: string) => string;
  /** True when a path exists. */
  exists: (path: string) => boolean;
  /** Write one error line. */
  error: (line: string) => void;
}

/** The effects the coverage step needs. */
export interface CoverageIo extends ReportFileIo {
  /** Repository root the declared command runs from and report paths sit under. */
  root: string;
  /** Validated consumer config. */
  config: MutationConfig;
  /** Create a directory, including parents. */
  mkdir: (path: string) => void;
  /** Copy one file. */
  copyFile: (from: string, to: string) => void;
  /** Run the declared shell command with inherited stdio and return its result. */
  runCommand: (command: string, cwd: string) => MutationCommandResult;
}

/** The effects the summary and baseline commands need. */
export interface ReportIo extends ReportFileIo {
  /** Repository root paths resolve under. */
  root: string;
  /** Validated consumer config. */
  config: MutationConfig;
  /** Create a directory, including parents. */
  mkdir: (path: string) => void;
  /** Write a file as UTF-8. */
  writeFile: (path: string, content: string) => void;
  /** Write one console line. */
  log: (line: string) => void;
}

/** The effects the compare command needs. */
export interface CompareIo extends ReportFileIo {
  /** Command-line arguments after the subcommand. */
  argv: readonly string[];
  /** Create a directory, including parents. */
  mkdir: (path: string) => void;
  /** Write a file as UTF-8. */
  writeFile: (path: string, content: string) => void;
  /** Write one console line. */
  log: (line: string) => void;
}

function readRequiredText(
  io: ReportFileIo,
  path: string,
  missingMessage: string,
): string | null {
  if (!io.exists(path)) {
    io.error(missingMessage);
    return null;
  }
  try {
    return io.readFile(path);
  } catch (error) {
    io.error(`Failed to read ${path}: ${String(error)}`);
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function filesShapeError(files: unknown): string | null {
  if (!isRecord(files)) {
    return "expected files to be an object";
  }
  for (const [file, entry] of Object.entries(files)) {
    if (!isRecord(entry) || !Array.isArray(entry.mutants)) {
      return `expected a mutants array on ${file}`;
    }
  }
  return null;
}

function testFilesShapeError(testFiles: unknown): string | null {
  if (testFiles === undefined) {
    return null;
  }
  if (!isRecord(testFiles)) {
    return "expected testFiles to be an object";
  }
  for (const [file, entry] of Object.entries(testFiles)) {
    if (
      !isRecord(entry) ||
      (entry.tests !== undefined && !Array.isArray(entry.tests))
    ) {
      return `expected a tests array on ${file}`;
    }
  }
  return null;
}

function reportShapeError(value: unknown): string | null {
  if (!isRecord(value)) {
    return "expected a JSON object";
  }
  return filesShapeError(value.files) ?? testFilesShapeError(value.testFiles);
}

function readReport(io: ReportFileIo, path: string): MutationReport | null {
  const text = readRequiredText(
    io,
    path,
    `Missing mutation report ${path}; run the mutation audits first.`,
  );
  if (text === null) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    io.error(`Invalid mutation report ${path}: ${String(error)}`);
    return null;
  }
  const shapeError = reportShapeError(parsed);
  if (shapeError !== null) {
    io.error(`Invalid mutation report ${path}: ${shapeError}`);
    return null;
  }
  return parsed as MutationReport;
}

function readLcov(io: ReportFileIo, path: string): string | null {
  return readRequiredText(
    io,
    path,
    `Missing coverage report ${path}; run the coverage step first.`,
  );
}

/**
 * Run the coverage command declared in the consumer config, verify its lcov
 * output and copy it into the audit artefact directory.
 *
 * @param io The validated config, root and effects to use.
 * @returns Zero on success, one when the config lacks coverage or lcov is missing, or the command status.
 */
export function runCoverage(io: CoverageIo): number {
  const command = io.config.coverage?.command;
  if (command === undefined) {
    io.error("no coverage command in mutation config");
    return 1;
  }
  const result = io.runCommand(command, io.root);
  if (result.status !== 0) {
    io.error(commandFailureMessage("coverage command", result));
    return result.status;
  }
  const lcovPath = repoPath(io.root, LCOV_PATH);
  if (!io.exists(lcovPath)) {
    io.error(
      `Missing coverage report ${lcovPath}; the coverage command must write lcov.info.`,
    );
    return 1;
  }
  const artefactDir = repoPath(io.root, setupArtefactDir(io.config.setup));
  io.mkdir(artefactDir);
  io.copyFile(lcovPath, repoPath(io.root, setupLcovPath(io.config.setup)));
  return 0;
}

/**
 * Read the dry-run net time from the optional run log.
 *
 * @param io The report effects.
 * @returns The dry-run net time in milliseconds, or null when no log exists.
 */
type OptionalNumber =
  | { readonly kind: "ok"; readonly value: number | null }
  | { readonly kind: "error" };

function dryRunNetMs(
  io: ReportFileIo & { root: string; config: MutationConfig },
): OptionalNumber {
  const logPath = repoPath(io.root, setupRunLogPath(io.config.setup));
  if (!io.exists(logPath)) {
    return { kind: "ok", value: null };
  }
  try {
    return { kind: "ok", value: parseDryRunNetMs(io.readFile(logPath)) };
  } catch (error) {
    io.error(`Failed to read ${logPath}: ${String(error)}`);
    return { kind: "error" };
  }
}

type TextResult =
  { readonly kind: "ok"; readonly text: string } | { readonly kind: "error" };

function readScriptLcov(io: ReportIo): TextResult {
  const lcovPath = repoPath(io.root, setupLcovPath(io.config.setup));
  if (io.config.coverage !== undefined) {
    const lcov = readLcov(io, lcovPath);
    return lcov === null ? { kind: "error" } : { kind: "ok", text: lcov };
  }
  if (!io.exists(lcovPath)) {
    return { kind: "ok", text: "" };
  }
  const lcov = readRequiredText(io, lcovPath, "");
  return lcov === null ? { kind: "error" } : { kind: "ok", text: lcov };
}

/**
 * Summarise the configured StrykerJS report against fresh lcov and write the
 * summary markdown and survivor ledger.
 *
 * @param io The root, config and effects to use.
 * @returns Zero on success or one when a required report is missing or malformed.
 */
export function runSummary(io: ReportIo): number {
  const stryker = io.config.stryker;
  if (stryker === undefined) {
    io.log("no stryker audit configured; summary skipped");
    return 0;
  }
  const reportPath = repoPath(io.root, setupReportPath(io.config.setup));
  const report = readReport(io, reportPath);
  if (report === null) {
    return 1;
  }
  const lcov = readScriptLcov(io);
  if (lcov.kind === "error") {
    return 1;
  }
  const dryRun = dryRunNetMs(io);
  if (dryRun.kind === "error") {
    return 1;
  }
  const summary = summariseMutation({
    report,
    lcov: lcov.text,
    dryRunNetMs: dryRun.value,
  });
  const outDir = repoPath(io.root, setupSummaryDir(io.config.setup));
  io.mkdir(outDir);
  io.writeFile(repoPath(outDir, "module-summary.md"), summary.markdown);
  io.writeFile(repoPath(outDir, "survivors.csv"), summary.ledger);
  for (const line of summary.console) {
    io.log(line);
  }
  return 0;
}

function readDotNetReports(io: ReportIo): NamedMutationReport[] | null {
  const dotnet: NamedMutationReport[] = [];
  for (const target of io.config.dotnet ?? []) {
    const path = repoPath(
      io.root,
      dotNetReportPath(io.config.setup, target.name),
    );
    const report = readReport(io, path);
    if (report === null) {
      return null;
    }
    dotnet.push({ name: target.name, report });
  }
  return dotnet;
}

type ScriptBaselineData =
  | {
      readonly kind: "ok";
      readonly scripts?: MutationReport;
      readonly lcov?: string;
    }
  | { readonly kind: "error" };

function readScriptBaselineData(io: ReportIo): ScriptBaselineData {
  if (io.config.stryker === undefined) {
    return { kind: "ok" };
  }
  const reportPath = repoPath(io.root, setupReportPath(io.config.setup));
  const scripts = readReport(io, reportPath);
  if (scripts === null) {
    return { kind: "error" };
  }
  const lcov = readScriptLcov(io);
  if (lcov.kind === "error") {
    return { kind: "error" };
  }
  return { kind: "ok", scripts, lcov: lcov.text };
}

/**
 * Render the committed mutation baseline from the configured reports, fresh
 * lcov and optional run log.
 *
 * @param io The root, config and effects to use.
 * @returns Zero on success or one when a required report is missing or malformed.
 */
export function runBaseline(io: ReportIo): number {
  const dotnet = readDotNetReports(io);
  if (dotnet === null) {
    return 1;
  }
  const script = readScriptBaselineData(io);
  if (script.kind === "error") {
    return 1;
  }
  const dryRun = dryRunNetMs(io);
  if (dryRun.kind === "error") {
    return 1;
  }
  const markdown = renderMutationBaseline(
    {
      dotnet,
      ...(script.scripts === undefined ? {} : { scripts: script.scripts }),
    },
    {
      ...(script.lcov === undefined ? {} : { lcov: script.lcov }),
      dryRunNetMs: dryRun.value,
    },
  );
  io.mkdir(repoPath(io.root, setupBaselineDir(io.config.setup)));
  const outPath = repoPath(io.root, setupBaselinePath(io.config.setup));
  io.writeFile(outPath, markdown);
  io.log(`wrote ${outPath}`);
  return 0;
}

type CompareDiff =
  | ReturnType<typeof compareMutationReports>
  | ReturnType<typeof compareSurvivors>;

type CompareOutcome =
  | { readonly kind: "ok"; readonly diff: CompareDiff }
  | { readonly kind: "error"; readonly status: number };

function compareReportFiles(
  io: CompareIo,
  beforePath: string,
  afterPath: string,
): CompareOutcome {
  const before = readReport(io, beforePath);
  if (before === null) {
    return { kind: "error", status: 1 };
  }
  const after = readReport(io, afterPath);
  if (after === null) {
    return { kind: "error", status: 1 };
  }
  return {
    kind: "ok",
    diff: compareMutationReports(before, after),
  };
}

function compareLedgerFiles(
  io: CompareIo,
  beforePath: string,
  afterPath: string,
): CompareOutcome {
  const beforeText = readRequiredText(
    io,
    beforePath,
    `Missing survivor ledger ${beforePath}.`,
  );
  if (beforeText === null) {
    return { kind: "error", status: 1 };
  }
  const afterText = readRequiredText(
    io,
    afterPath,
    `Missing survivor ledger ${afterPath}.`,
  );
  if (afterText === null) {
    return { kind: "error", status: 1 };
  }
  return {
    kind: "ok",
    diff: compareSurvivors(
      parseSurvivorsCsv(beforeText),
      parseSurvivorsCsv(afterText),
    ),
  };
}

/**
 * Diff two Stryker reports or two survivor ledgers and print the comparison.
 *
 * @param io The arguments and effects to use.
 * @returns Zero on success, one on a missing/invalid input, two on usage or mixed inputs.
 */
export function runCompare(io: CompareIo): number {
  const [beforePath, afterPath, outDir] = io.argv;
  if (
    beforePath === undefined ||
    afterPath === undefined ||
    io.argv.length > 3
  ) {
    io.error(COMPARE_USAGE);
    return 2;
  }
  const beforeIsReport = beforePath.endsWith(".json");
  if (beforeIsReport !== afterPath.endsWith(".json")) {
    io.error(
      "compare takes two Stryker report.json files or two survivor CSV ledgers",
    );
    return 2;
  }
  const outcome = beforeIsReport
    ? compareReportFiles(io, beforePath, afterPath)
    : compareLedgerFiles(io, beforePath, afterPath);
  if (outcome.kind === "error") {
    return outcome.status;
  }
  const comparison = compareReport(outcome.diff);
  for (const line of comparison.console) {
    io.log(line);
  }
  if (outDir !== undefined) {
    io.mkdir(outDir);
    io.writeFile(repoPath(outDir, "compare.md"), comparison.markdown);
  }
  return 0;
}
