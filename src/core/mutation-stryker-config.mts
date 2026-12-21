// core/mutation-stryker-config.mts — engine-owned StrykerJS and Stryker.NET
// config generation and per-setup artefact paths for schema v3 configs.

import type { MutationConfigStryker } from "./mutation-config.mts";

/** Absolute StrykerJS CLI entry point installed in the harness images. */
export const STRYKER_CORE_SCRIPT =
  "/opt/mutation-harness/stryker/node_modules/@stryker-mutator/core/bin/stryker.js";

/** Default mutant timeout budget in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 10000;

/** Default mutant timeout factor. */
export const DEFAULT_TIMEOUT_FACTOR = 0.1;

/** Default dry-run timeout in minutes. */
export const DEFAULT_DRY_RUN_TIMEOUT_MINUTES = 20;

/** Engine default sandbox ignore patterns. */
export const DEFAULT_IGNORE_PATTERNS: readonly string[] = [
  ".mutation-testing/**",
  "coverage/**",
  ".git/**",
  "**/node_modules/**",
];

/**
 * Repo-relative artefact directory for one setup. Default keeps the historic
 * `.mutation-testing/` layout; named setups are isolated under
 * `.mutation-testing/<setup>/`.
 *
 * @param setup Selected setup name.
 * @returns Repo-relative artefact directory.
 */
export function setupArtefactDir(setup: string): string {
  return setup === "default"
    ? ".mutation-testing"
    : `.mutation-testing/${setup}`;
}

/** Repo-relative StrykerJS JSON report path for one setup. */
export function setupReportPath(setup: string): string {
  return `${setupArtefactDir(setup)}/report.json`;
}

/** Repo-relative copied lcov path for one setup. */
export function setupLcovPath(setup: string): string {
  return `${setupArtefactDir(setup)}/lcov.info`;
}

/** Repo-relative StrykerJS run log path for one setup. */
export function setupRunLogPath(setup: string): string {
  return `${setupArtefactDir(setup)}/run.log`;
}

/** Repo-relative summary output directory for one setup. */
export function setupSummaryDir(setup: string): string {
  return `${setupArtefactDir(setup)}/summary`;
}

/** Repo-relative incremental cache path for one setup. */
export function setupIncrementalPath(setup: string): string {
  return `${setupArtefactDir(setup)}/incremental.json`;
}

/** Repo-relative Stryker sandbox directory for one setup. */
export function setupSandboxPath(setup: string): string {
  return `${setupArtefactDir(setup)}/sandbox`;
}

/** Repo-relative generated StrykerJS config path for one setup. */
export function setupStrykerConfigPath(setup: string): string {
  return `${setupArtefactDir(setup)}/stryker.config.mjs`;
}

/** Repo-relative baseline directory: committed for default, isolated otherwise. */
export function setupBaselineDir(setup: string): string {
  return setup === "default" ? "tools/mutation" : setupArtefactDir(setup);
}

/** Repo-relative baseline path: committed only for default, isolated otherwise. */
export function setupBaselinePath(setup: string): string {
  return `${setupBaselineDir(setup)}/BASELINE.md`;
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }
  return value.slice(0, end);
}

function absoluteRepoPath(root: string, relativePath: string): string {
  return `${stripTrailingSlashes(root)}/${relativePath}`;
}

function withDefault<T>(value: T | undefined, fallback: T): T {
  return value === undefined ? fallback : value;
}

/**
 * Compare strings in codepoint order, independent of host locale.
 *
 * @param left Left-hand string.
 * @param right Right-hand string.
 * @returns Negative, zero or positive ordering value.
 */
export function compareCodeUnits(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

/**
 * Select tap test files from `git ls-files` output: trim paths, drop blanks
 * and named exclusions, and sort in codepoint order.
 *
 * @param gitFiles Newline-separated paths from git ls-files.
 * @param excludedTests Repository-relative test paths to drop.
 * @returns Selected test paths in codepoint order.
 */
export function selectTestFiles(
  gitFiles: string,
  excludedTests: ReadonlySet<string>,
): string[] {
  return gitFiles
    .split("\n")
    .map((file) => file.trim())
    .filter((file) => file.length > 0 && !excludedTests.has(file))
    .sort(compareCodeUnits);
}

/** Context needed to generate one StrykerJS config object. */
export interface StrykerJsConfigContext {
  /** Repository root path. */
  readonly root: string;
  /** Selected setup name (artefact namespace). */
  readonly setup: string;
  /** Resolved audit concurrency. */
  readonly concurrency: number;
  /** Tap test files selected from git; ignored for Vitest. */
  readonly testFiles: readonly string[];
}

function runnerConfig(
  stryker: MutationConfigStryker,
  context: StrykerJsConfigContext,
): Record<string, unknown> {
  if (stryker.runner === "tap") {
    return { tap: { testFiles: [...context.testFiles] } };
  }
  return {
    vitest: {
      configFile: absoluteRepoPath(
        context.root,
        stryker.vitestConfigFile as string,
      ),
    },
  };
}

function resolvedThresholds(
  stryker: MutationConfigStryker,
): Record<string, number | null> {
  const thresholds = stryker.thresholds;
  const breakThreshold =
    thresholds?.break === undefined ? null : thresholds.break;
  return {
    high: thresholds?.high ?? 100,
    low: thresholds?.low ?? 0,
    break: breakThreshold,
  };
}

function ignorePatternsFor(stryker: MutationConfigStryker): string[] {
  return [
    ...new Set([
      ...DEFAULT_IGNORE_PATTERNS,
      ...withDefault(stryker.ignorePatterns, []),
    ]),
  ];
}

/**
 * Build the StrykerJS configuration object the engine generates for an audit.
 *
 * @param stryker Validated consumer StrykerJS config data.
 * @param context Repository root, concurrency and selected tap test files.
 * @returns A JSON-serialisable StrykerJS config object.
 */
export function buildStrykerJsConfig(
  stryker: MutationConfigStryker,
  context: StrykerJsConfigContext,
): Record<string, unknown> {
  return {
    testRunner: stryker.runner,
    ...runnerConfig(stryker, context),
    mutate: [...stryker.mutate],
    coverageAnalysis: "perTest",
    reporters: ["json", "clear-text"],
    concurrency: context.concurrency,
    timeoutMS: withDefault(stryker.timeoutMS, DEFAULT_TIMEOUT_MS),
    timeoutFactor: withDefault(stryker.timeoutFactor, DEFAULT_TIMEOUT_FACTOR),
    dryRunTimeoutMinutes: withDefault(
      stryker.dryRunTimeoutMinutes,
      DEFAULT_DRY_RUN_TIMEOUT_MINUTES,
    ),
    thresholds: resolvedThresholds(stryker),
    incremental: withDefault(stryker.incremental, false),
    incrementalFile: absoluteRepoPath(
      context.root,
      setupIncrementalPath(context.setup),
    ),
    jsonReporter: {
      fileName: absoluteRepoPath(context.root, setupReportPath(context.setup)),
    },
    tempDirName: absoluteRepoPath(
      context.root,
      setupSandboxPath(context.setup),
    ),
    ignorePatterns: ignorePatternsFor(stryker),
  };
}

/**
 * Render one generated StrykerJS config module.
 *
 * @param config The JSON-serialisable config object.
 * @returns ESM source exporting the config as default.
 */
export function renderStrykerJsConfigModule(config: unknown): string {
  return `// Generated by mutation-harness; do not edit.\nexport default ${JSON.stringify(config, null, 2)};\n`;
}

/**
 * Repo-relative generated Stryker.NET config path for a setup and target.
 *
 * @param setup Selected setup name.
 * @param name The .NET target name.
 * @returns Repo-relative path under the setup's isolated artefact dir.
 */
export function dotNetConfigPath(setup: string, name: string): string {
  return `${setupArtefactDir(setup)}/stryker-${name.toLowerCase()}.json`;
}

/**
 * Repo-relative Stryker.NET output directory for a setup and target.
 *
 * @param setup Selected setup name.
 * @param name The .NET target name.
 * @returns Repo-relative output directory under the setup's artefact dir.
 */
export function dotNetOutputDir(setup: string, name: string): string {
  return `${setupArtefactDir(setup)}/${name.toLowerCase()}`;
}

/**
 * Repo-relative Stryker.NET JSON report path for a setup and target.
 *
 * @param setup Selected setup name.
 * @param name The .NET target name.
 * @returns Repo-relative report path under the setup's artefact dir.
 */
export function dotNetReportPath(setup: string, name: string): string {
  return `${dotNetOutputDir(setup, name)}/reports/mutation-report.json`;
}

/**
 * Render a Stryker.NET config file from its inline JSON config.
 *
 * @param strykerConfig The consumer-provided Stryker.NET config object.
 * @returns Pretty JSON with a trailing newline.
 */
export function renderDotNetConfig(
  strykerConfig: Readonly<Record<string, unknown>>,
): string {
  return `${JSON.stringify(strykerConfig, null, 2)}\n`;
}
