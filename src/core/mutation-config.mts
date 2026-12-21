// core/mutation-config.mts — schema v2 validation for consumer mutation configs.
//
// Consumers own config data only: scope, exclusions, runner choice, pins,
// coverage command, image pin and .NET targets. The harness owns Stryker
// config generation, validation and orchestration.

/** Coverage step configuration: one shell command from the repo root. */
export interface MutationConfigCoverage {
  /** Command that writes `coverage/lcov.info` from the repo root. */
  readonly command: string;
}

/** Optional StrykerJS threshold overrides. */
export interface MutationConfigStrykerThresholds {
  /** High threshold score; defaults to 100. */
  readonly high?: number;
  /** Low threshold score; defaults to 0. */
  readonly low?: number;
  /** Break threshold score or null; defaults to null. */
  readonly break?: number | null;
}

/** StrykerJS audit configuration. */
export interface MutationConfigStryker {
  /** Working directory the Stryker command runs from. */
  readonly cwd: string;
  /** Test runner adapter kind. */
  readonly runner: "tap" | "vitest";
  /** Repository-relative Vitest config file (vitest runner only). */
  readonly vitestConfigFile?: string;
  /** Git pathspecs selecting tap test files (tap runner only). */
  readonly testGlobs?: readonly string[];
  /** Stryker mutate selectors (relative to `cwd`). */
  readonly mutate: readonly string[];
  /** Tap test files excluded from selection with a measured reason. */
  readonly excludedTests?: Readonly<Record<string, string>>;
  /** Mutant timeout budget in milliseconds; defaults to 10000. */
  readonly timeoutMS?: number;
  /** Mutant timeout factor; defaults to 0.1. */
  readonly timeoutFactor?: number;
  /** Dry-run timeout in minutes; defaults to 20. */
  readonly dryRunTimeoutMinutes?: number;
  /** Optional threshold overrides. */
  readonly thresholds?: MutationConfigStrykerThresholds;
  /** Resumable incremental mode; defaults to false. */
  readonly incremental?: boolean;
  /** Extra sandbox ignore patterns merged after the engine defaults. */
  readonly ignorePatterns?: readonly string[];
}

/** One Stryker.NET target with its complete Stryker.NET config JSON. */
export interface MutationConfigDotNetTarget {
  /** Short label used in baseline output and output directory naming. */
  readonly name: string;
  /** Directory containing the test project Stryker.NET runs from. */
  readonly testProjectDir: string;
  /** Complete Stryker.NET config file JSON (the `stryker-config` object). */
  readonly strykerConfig: Readonly<Record<string, unknown>>;
}

/** Validated consumer mutation configuration. */
export interface MutationConfig {
  /** Schema version; only version 2 is supported. */
  readonly schemaVersion: 2;
  /** Optional immutable image pin; omitted means the host uses latest. */
  readonly image?: string;
  /** Optional coverage step. */
  readonly coverage?: MutationConfigCoverage;
  /** Optional StrykerJS audit. */
  readonly stryker?: MutationConfigStryker;
  /** Optional Stryker.NET targets in audit order. */
  readonly dotnet?: readonly MutationConfigDotNetTarget[];
}

/** Parsed configuration or a stable validation error. */
export type MutationConfigResult =
  | { readonly kind: "ok"; readonly config: MutationConfig }
  | { readonly kind: "error"; readonly message: string };

function error(message: string): MutationConfigResult {
  return { kind: "error", message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isPositiveNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value > 0;
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every(isNonEmptyString);
}

const DIGEST_PIN = /^[^@\s]+@sha256:[0-9a-f]{64}$/u;

type ImageResult =
  | { readonly kind: "ok"; readonly image?: string }
  | { readonly kind: "error"; readonly message: string };

function parseImage(value: unknown): ImageResult {
  if (value === undefined) {
    return { kind: "ok" };
  }
  if (!isNonEmptyString(value)) {
    return { kind: "error", message: "image must be a non-empty string" };
  }
  if (!DIGEST_PIN.test(value)) {
    return {
      kind: "error",
      message:
        "image must be a digest-pinned reference ending in @sha256:<64 hex>",
    };
  }
  const reference = value.slice(0, value.indexOf("@"));
  if (reference.endsWith(":latest")) {
    return {
      kind: "error",
      message: "image must not use the mutable latest tag",
    };
  }
  return { kind: "ok", image: value };
}

function parseCoverage(value: unknown): MutationConfigCoverage | string {
  if (!isRecord(value)) {
    return "coverage must be an object";
  }
  if (!isNonEmptyString(value.command)) {
    return "coverage.command must be a non-empty string";
  }
  return { command: value.command };
}

function parseThresholds(
  value: unknown,
): MutationConfigStrykerThresholds | string {
  if (!isRecord(value)) {
    return "stryker.thresholds must be an object";
  }
  const { high, low, break: breakThreshold } = value;
  if (high !== undefined && !isFiniteNumber(high)) {
    return "stryker.thresholds.high must be a number";
  }
  if (low !== undefined && !isFiniteNumber(low)) {
    return "stryker.thresholds.low must be a number";
  }
  if (
    breakThreshold !== undefined &&
    breakThreshold !== null &&
    !isFiniteNumber(breakThreshold)
  ) {
    return "stryker.thresholds.break must be a number or null";
  }
  return {
    ...(high === undefined ? {} : { high }),
    ...(low === undefined ? {} : { low }),
    ...(breakThreshold === undefined ? {} : { break: breakThreshold }),
  };
}

function parseExcludedTests(
  value: unknown,
  runner: MutationConfigStryker["runner"],
): Readonly<Record<string, string>> | string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (runner === "vitest") {
    return "stryker.excludedTests is not valid for the vitest runner";
  }
  if (!isRecord(value) || !Object.values(value).every(isNonEmptyString)) {
    return "stryker.excludedTests must map test paths to non-empty reasons";
  }
  return { ...(value as Readonly<Record<string, string>>) };
}

function parseStryker(value: unknown): MutationConfigStryker | string {
  if (!isRecord(value)) {
    return "stryker must be an object";
  }
  if (!isNonEmptyString(value.cwd)) {
    return "stryker.cwd must be a non-empty string";
  }
  const runner = value.runner;
  if (runner !== "tap" && runner !== "vitest") {
    return 'stryker.runner must be "tap" or "vitest"';
  }
  if (runner === "tap") {
    if (value.vitestConfigFile !== undefined) {
      return "stryker.vitestConfigFile is not valid for the tap runner";
    }
    if (!isStringArray(value.testGlobs) || value.testGlobs.length === 0) {
      return "stryker.testGlobs must be a non-empty array of non-empty strings";
    }
  } else {
    if (value.testGlobs !== undefined) {
      return "stryker.testGlobs is not valid for the vitest runner";
    }
    if (!isNonEmptyString(value.vitestConfigFile)) {
      return "stryker.vitestConfigFile must be a non-empty string";
    }
  }
  if (!isStringArray(value.mutate) || value.mutate.length === 0) {
    return "stryker.mutate must be a non-empty array of non-empty strings";
  }
  const excludedTests = parseExcludedTests(value.excludedTests, runner);
  if (typeof excludedTests === "string") {
    return excludedTests;
  }
  const timeoutMS = value.timeoutMS;
  if (timeoutMS !== undefined && !isPositiveInteger(timeoutMS)) {
    return "stryker.timeoutMS must be a positive integer";
  }
  const timeoutFactor = value.timeoutFactor;
  if (
    timeoutFactor !== undefined &&
    (!isFiniteNumber(timeoutFactor) || timeoutFactor < 0)
  ) {
    return "stryker.timeoutFactor must be a non-negative finite number";
  }
  const dryRunTimeoutMinutes = value.dryRunTimeoutMinutes;
  if (
    dryRunTimeoutMinutes !== undefined &&
    !isPositiveNumber(dryRunTimeoutMinutes)
  ) {
    return "stryker.dryRunTimeoutMinutes must be a positive number";
  }
  let thresholds: MutationConfigStrykerThresholds | undefined;
  if (value.thresholds !== undefined) {
    const parsedThresholds = parseThresholds(value.thresholds);
    if (typeof parsedThresholds === "string") {
      return parsedThresholds;
    }
    thresholds = parsedThresholds;
  }
  const incremental = value.incremental;
  if (incremental !== undefined && typeof incremental !== "boolean") {
    return "stryker.incremental must be a boolean";
  }
  const ignorePatterns = value.ignorePatterns;
  if (ignorePatterns !== undefined && !isStringArray(ignorePatterns)) {
    return "stryker.ignorePatterns must be an array of non-empty strings";
  }
  return {
    cwd: value.cwd,
    runner,
    ...(runner === "tap"
      ? { testGlobs: [...(value.testGlobs as readonly string[])] }
      : { vitestConfigFile: value.vitestConfigFile as string }),
    mutate: [...(value.mutate as readonly string[])],
    ...(excludedTests === undefined ? {} : { excludedTests }),
    ...(timeoutMS === undefined ? {} : { timeoutMS }),
    ...(timeoutFactor === undefined ? {} : { timeoutFactor }),
    ...(dryRunTimeoutMinutes === undefined ? {} : { dryRunTimeoutMinutes }),
    ...(thresholds === undefined ? {} : { thresholds }),
    ...(incremental === undefined ? {} : { incremental }),
    ...(ignorePatterns === undefined
      ? {}
      : { ignorePatterns: [...(ignorePatterns as readonly string[])] }),
  };
}

function parseDotNetTarget(
  value: unknown,
  index: number,
): MutationConfigDotNetTarget | string {
  if (!isRecord(value)) {
    return `dotnet[${index}] must be an object`;
  }
  if (!isNonEmptyString(value.name)) {
    return `dotnet[${index}].name must be a non-empty string`;
  }
  if (!isNonEmptyString(value.testProjectDir)) {
    return `dotnet[${index}].testProjectDir must be a non-empty string`;
  }
  if (!isRecord(value.strykerConfig)) {
    return `dotnet[${index}].strykerConfig must be an object`;
  }
  return {
    name: value.name,
    testProjectDir: value.testProjectDir,
    strykerConfig: value.strykerConfig,
  };
}

function parseDotNet(
  value: unknown,
): readonly MutationConfigDotNetTarget[] | string {
  if (!Array.isArray(value)) {
    return "dotnet must be an array";
  }
  const targets: MutationConfigDotNetTarget[] = [];
  for (const [index, entry] of value.entries()) {
    const parsed = parseDotNetTarget(entry, index);
    if (typeof parsed === "string") {
      return parsed;
    }
    targets.push(parsed);
  }
  return targets;
}

function checkSchemaVersion(input: Record<string, unknown>): string | null {
  if (!("schemaVersion" in input)) {
    return "mutation config requires schemaVersion: 2";
  }
  if (input.schemaVersion !== 2) {
    return `unsupported mutation config schemaVersion: ${String(input.schemaVersion)} (expected 2)`;
  }
  return null;
}

/**
 * Validate a parsed mutation configuration object.
 *
 * @param input The parsed JSON value.
 * @returns The validated config or a stable validation error.
 */
export function parseMutationConfig(input: unknown): MutationConfigResult {
  if (!isRecord(input)) {
    return error("mutation config must be an object");
  }
  const versionError = checkSchemaVersion(input);
  if (versionError !== null) {
    return error(versionError);
  }
  const image = parseImage(input.image);
  if (image.kind === "error") {
    return error(image.message);
  }
  let coverage: MutationConfigCoverage | undefined;
  if (input.coverage !== undefined) {
    const parsedCoverage = parseCoverage(input.coverage);
    if (typeof parsedCoverage === "string") {
      return error(parsedCoverage);
    }
    coverage = parsedCoverage;
  }
  let stryker: MutationConfigStryker | undefined;
  if (input.stryker !== undefined) {
    const parsedStryker = parseStryker(input.stryker);
    if (typeof parsedStryker === "string") {
      return error(parsedStryker);
    }
    stryker = parsedStryker;
  }
  let dotnet: readonly MutationConfigDotNetTarget[] | undefined;
  if (input.dotnet !== undefined) {
    const parsedDotNet = parseDotNet(input.dotnet);
    if (typeof parsedDotNet === "string") {
      return error(parsedDotNet);
    }
    dotnet = parsedDotNet;
  }
  return {
    kind: "ok",
    config: {
      schemaVersion: 2,
      ...(image.image === undefined ? {} : { image: image.image }),
      ...(coverage === undefined ? {} : { coverage }),
      ...(stryker === undefined ? {} : { stryker }),
      ...(dotnet === undefined ? {} : { dotnet }),
    },
  };
}

/**
 * Parse and validate mutation configuration JSON text.
 *
 * @param text The config file's text.
 * @returns The validated config or a stable JSON/validation error.
 */
export function parseMutationConfigText(text: string): MutationConfigResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    return error(`invalid mutation config JSON: ${String(cause)}`);
  }
  return parseMutationConfig(parsed);
}
