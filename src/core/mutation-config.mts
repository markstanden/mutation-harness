// core/mutation-config.mts — schema v3 validation for consumer mutation configs.
//
// Consumers own config data only: named setups (default plus trials), scope,
// exclusions, runner choice, pins, coverage command, image pin and .NET
// targets. The harness owns Stryker config generation, validation and
// orchestration.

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

/** One named mutation setup. */
export interface MutationSetup {
  /** Named setup explicitly inherits the default setup when set. */
  readonly extends?: "default";
  /** Optional StrykerJS audit for this setup. */
  readonly stryker?: MutationConfigStryker;
  /** Optional Stryker.NET targets in audit order. */
  readonly dotnet?: readonly MutationConfigDotNetTarget[];
}

/** Validated consumer configuration file with all named setups resolved. */
export interface MutationHarnessConfig {
  /** Schema version; only version 3 is supported. */
  readonly schemaVersion: 3;
  /** Optional immutable image pin; omitted means the host uses latest. */
  readonly image?: string;
  /** Optional shared coverage step. */
  readonly coverage?: MutationConfigCoverage;
  /** Named setups; `default` is required. */
  readonly setups: Readonly<Record<string, MutationSetup>>;
}

/** Resolved configuration for one selected named setup. */
export interface MutationConfig {
  /** Schema version; only version 3 is supported. */
  readonly schemaVersion: 3;
  /** Selected setup name. */
  readonly setup: string;
  /** Optional immutable image pin; omitted means the host uses latest. */
  readonly image?: string;
  /** Optional shared coverage step. */
  readonly coverage?: MutationConfigCoverage;
  /** Optional StrykerJS audit. */
  readonly stryker?: MutationConfigStryker;
  /** Optional Stryker.NET targets in audit order. */
  readonly dotnet?: readonly MutationConfigDotNetTarget[];
}

/** Parsed configuration file or a stable validation error. */
export type MutationHarnessConfigResult =
  | { readonly kind: "ok"; readonly config: MutationHarnessConfig }
  | { readonly kind: "error"; readonly message: string };

/** Selected setup configuration or a stable error. */
export type MutationConfigResult =
  | { readonly kind: "ok"; readonly config: MutationConfig }
  | { readonly kind: "error"; readonly message: string };

function error(message: string): MutationHarnessConfigResult {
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

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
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

interface StrykerRunnerFields {
  readonly runner: "tap" | "vitest";
  readonly testGlobs?: readonly string[];
  readonly vitestConfigFile?: string;
}

function parseTapFields(
  value: Record<string, unknown>,
): StrykerRunnerFields | string {
  if (value.vitestConfigFile !== undefined) {
    return "stryker.vitestConfigFile is not valid for the tap runner";
  }
  if (!isStringArray(value.testGlobs) || value.testGlobs.length === 0) {
    return "stryker.testGlobs must be a non-empty array of non-empty strings";
  }
  return { runner: "tap", testGlobs: [...value.testGlobs] };
}

function parseVitestFields(
  value: Record<string, unknown>,
): StrykerRunnerFields | string {
  if (value.testGlobs !== undefined) {
    return "stryker.testGlobs is not valid for the vitest runner";
  }
  if (!isNonEmptyString(value.vitestConfigFile)) {
    return "stryker.vitestConfigFile must be a non-empty string";
  }
  return { runner: "vitest", vitestConfigFile: value.vitestConfigFile };
}

function parseRunnerFields(
  value: Record<string, unknown>,
): StrykerRunnerFields | string {
  const runner = value.runner;
  if (runner !== "tap" && runner !== "vitest") {
    return 'stryker.runner must be "tap" or "vitest"';
  }
  return runner === "tap" ? parseTapFields(value) : parseVitestFields(value);
}

function parseMutate(value: unknown): readonly string[] | string {
  if (!isStringArray(value) || value.length === 0) {
    return "stryker.mutate must be a non-empty array of non-empty strings";
  }
  return [...value];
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

function parseOptionalNumber(
  value: unknown,
  isValid: (raw: unknown) => raw is number,
  message: string,
): number | undefined | string {
  if (value === undefined) {
    return undefined;
  }
  return isValid(value) ? value : message;
}

function parseThresholdNumber(
  value: unknown,
  field: "high" | "low",
): number | undefined | string {
  if (value === undefined) {
    return undefined;
  }
  return isFiniteNumber(value)
    ? value
    : `stryker.thresholds.${field} must be a number`;
}

function parseThresholdBreak(
  value: unknown,
): number | null | undefined | string {
  if (value === undefined || value === null) {
    return value;
  }
  return isFiniteNumber(value)
    ? value
    : "stryker.thresholds.break must be a number or null";
}

function buildThresholds(
  high: number | undefined,
  low: number | undefined,
  breakThreshold: number | null | undefined,
): MutationConfigStrykerThresholds {
  return {
    ...(high === undefined ? {} : { high }),
    ...(low === undefined ? {} : { low }),
    ...(breakThreshold === undefined ? {} : { break: breakThreshold }),
  };
}

function parseThresholds(
  value: unknown,
): MutationConfigStrykerThresholds | string {
  if (!isRecord(value)) {
    return "stryker.thresholds must be an object";
  }
  const high = parseThresholdNumber(value.high, "high");
  if (typeof high === "string") {
    return high;
  }
  const low = parseThresholdNumber(value.low, "low");
  if (typeof low === "string") {
    return low;
  }
  const breakThreshold = parseThresholdBreak(value.break);
  if (typeof breakThreshold === "string") {
    return breakThreshold;
  }
  return buildThresholds(high, low, breakThreshold);
}

interface StrykerPins {
  readonly timeoutMS?: number;
  readonly timeoutFactor?: number;
  readonly dryRunTimeoutMinutes?: number;
  readonly thresholds?: MutationConfigStrykerThresholds;
}

function buildPins(
  timeoutMS: number | undefined,
  timeoutFactor: number | undefined,
  dryRunTimeoutMinutes: number | undefined,
  thresholds: MutationConfigStrykerThresholds | undefined,
): StrykerPins {
  return {
    ...(timeoutMS === undefined ? {} : { timeoutMS }),
    ...(timeoutFactor === undefined ? {} : { timeoutFactor }),
    ...(dryRunTimeoutMinutes === undefined ? {} : { dryRunTimeoutMinutes }),
    ...(thresholds === undefined ? {} : { thresholds }),
  };
}

function parsePins(value: Record<string, unknown>): StrykerPins | string {
  const timeoutMS = parseOptionalNumber(
    value.timeoutMS,
    isPositiveInteger,
    "stryker.timeoutMS must be a positive integer",
  );
  if (typeof timeoutMS === "string") {
    return timeoutMS;
  }
  const timeoutFactor = parseOptionalNumber(
    value.timeoutFactor,
    isNonNegativeFiniteNumber,
    "stryker.timeoutFactor must be a non-negative finite number",
  );
  if (typeof timeoutFactor === "string") {
    return timeoutFactor;
  }
  const dryRunTimeoutMinutes = parseOptionalNumber(
    value.dryRunTimeoutMinutes,
    isPositiveNumber,
    "stryker.dryRunTimeoutMinutes must be a positive number",
  );
  if (typeof dryRunTimeoutMinutes === "string") {
    return dryRunTimeoutMinutes;
  }
  if (value.thresholds === undefined) {
    return buildPins(timeoutMS, timeoutFactor, dryRunTimeoutMinutes, undefined);
  }
  const thresholds = parseThresholds(value.thresholds);
  if (typeof thresholds === "string") {
    return thresholds;
  }
  return buildPins(timeoutMS, timeoutFactor, dryRunTimeoutMinutes, thresholds);
}

interface StrykerModes {
  readonly incremental?: boolean;
  readonly ignorePatterns?: readonly string[];
}

function parseModes(value: Record<string, unknown>): StrykerModes | string {
  const incremental = value.incremental;
  if (incremental !== undefined && typeof incremental !== "boolean") {
    return "stryker.incremental must be a boolean";
  }
  const ignorePatterns = value.ignorePatterns;
  if (ignorePatterns !== undefined && !isStringArray(ignorePatterns)) {
    return "stryker.ignorePatterns must be an array of non-empty strings";
  }
  return {
    ...(incremental === undefined ? {} : { incremental }),
    ...(ignorePatterns === undefined
      ? {}
      : { ignorePatterns: [...(ignorePatterns as readonly string[])] }),
  };
}

type StrykerOptions = StrykerPins & StrykerModes;

function parseStrykerOptions(
  value: Record<string, unknown>,
): StrykerOptions | string {
  const pins = parsePins(value);
  if (typeof pins === "string") {
    return pins;
  }
  const modes = parseModes(value);
  if (typeof modes === "string") {
    return modes;
  }
  return { ...pins, ...modes };
}

function assembleStryker(
  cwd: string,
  runner: StrykerRunnerFields,
  mutate: readonly string[],
  excludedTests: Readonly<Record<string, string>> | undefined,
  options: StrykerOptions,
): MutationConfigStryker {
  return {
    cwd,
    runner: runner.runner,
    ...(runner.runner === "tap"
      ? { testGlobs: runner.testGlobs }
      : { vitestConfigFile: runner.vitestConfigFile }),
    mutate,
    ...(excludedTests === undefined ? {} : { excludedTests }),
    ...options,
  };
}

function parseStryker(
  value: Record<string, unknown>,
): MutationConfigStryker | string {
  if (!isNonEmptyString(value.cwd)) {
    return "stryker.cwd must be a non-empty string";
  }
  const runner = parseRunnerFields(value);
  if (typeof runner === "string") {
    return runner;
  }
  const mutate = parseMutate(value.mutate);
  if (typeof mutate === "string") {
    return mutate;
  }
  const excludedTests = parseExcludedTests(value.excludedTests, runner.runner);
  if (typeof excludedTests === "string") {
    return excludedTests;
  }
  const options = parseStrykerOptions(value);
  if (typeof options === "string") {
    return options;
  }
  return assembleStryker(value.cwd, runner, mutate, excludedTests, options);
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

const SETUP_NAME = /^[a-z][a-z0-9-]*$/u;

type RawSetups = Readonly<Record<string, Record<string, unknown>>>;

function validateSetupOptions(
  name: string,
  raw: Record<string, unknown>,
): string | null {
  if (name === "default" && raw.extends !== undefined) {
    return "setups.default must not declare extends";
  }
  if (
    name !== "default" &&
    raw.extends !== undefined &&
    raw.extends !== "default"
  ) {
    return `setups.${name}.extends must be "default"`;
  }
  if (raw.stryker !== undefined && !isRecord(raw.stryker)) {
    return `setups.${name}.stryker must be an object`;
  }
  return null;
}

function validateSetupEntry(name: string, raw: unknown): string | null {
  if (!SETUP_NAME.test(name)) {
    return `invalid setup name: ${name}`;
  }
  if (!isRecord(raw)) {
    return `setups.${name} must be an object`;
  }
  return validateSetupOptions(name, raw);
}

function validateSetupMap(value: unknown): RawSetups | string {
  if (!isRecord(value)) {
    return "setups must be an object";
  }
  if (!Object.hasOwn(value, "default")) {
    return "setups must include default";
  }
  const setups: Record<string, Record<string, unknown>> = {};
  for (const [name, raw] of Object.entries(value)) {
    const entryError = validateSetupEntry(name, raw);
    if (entryError !== null) {
      return entryError;
    }
    setups[name] = raw as Record<string, unknown>;
  }
  return setups;
}

function mergedSetupRaw(
  name: string,
  raw: Record<string, unknown>,
  defaultRaw: Record<string, unknown>,
): Record<string, unknown> {
  if (name === "default" || raw.extends === undefined) {
    return raw;
  }
  const defaultStryker = isRecord(defaultRaw.stryker) ? defaultRaw.stryker : {};
  const overrideStryker = isRecord(raw.stryker) ? raw.stryker : {};
  const stryker =
    defaultRaw.stryker !== undefined || raw.stryker !== undefined
      ? { ...defaultStryker, ...overrideStryker }
      : undefined;
  const dotnet = raw.dotnet !== undefined ? raw.dotnet : defaultRaw.dotnet;
  return {
    ...(stryker === undefined ? {} : { stryker }),
    ...(dotnet === undefined ? {} : { dotnet }),
  };
}

function parseSetupValue(
  name: string,
  raw: Record<string, unknown>,
  merged: Record<string, unknown>,
): MutationSetup | string {
  let stryker: MutationConfigStryker | undefined;
  if (merged.stryker !== undefined) {
    const parsed = parseStryker(merged.stryker as Record<string, unknown>);
    if (typeof parsed === "string") {
      return `setups.${name}: ${parsed}`;
    }
    stryker = parsed;
  }
  let dotnet: readonly MutationConfigDotNetTarget[] | undefined;
  if (merged.dotnet !== undefined) {
    const parsed = parseDotNet(merged.dotnet);
    if (typeof parsed === "string") {
      return `setups.${name}: ${parsed}`;
    }
    dotnet = parsed;
  }
  return {
    ...(raw.extends === undefined ? {} : { extends: "default" as const }),
    ...(stryker === undefined ? {} : { stryker }),
    ...(dotnet === undefined ? {} : { dotnet }),
  };
}

function parseSetups(
  value: unknown,
): Readonly<Record<string, MutationSetup>> | string {
  const rawSetups = validateSetupMap(value);
  if (typeof rawSetups === "string") {
    return rawSetups;
  }
  const defaultRaw = rawSetups.default as Record<string, unknown>;
  const setups: Record<string, MutationSetup> = {};
  for (const [name, raw] of Object.entries(rawSetups)) {
    const merged = mergedSetupRaw(name, raw, defaultRaw);
    const parsed = parseSetupValue(name, raw, merged);
    if (typeof parsed === "string") {
      return parsed;
    }
    setups[name] = parsed;
  }
  return setups;
}

function checkSchemaVersion(input: Record<string, unknown>): string | null {
  if (!("schemaVersion" in input)) {
    return "mutation config requires schemaVersion: 3";
  }
  if (input.schemaVersion !== 3) {
    return `unsupported mutation config schemaVersion: ${String(input.schemaVersion)} (expected 3)`;
  }
  return null;
}

/**
 * Validate a parsed mutation configuration object.
 *
 * @param input The parsed JSON value.
 * @returns The validated config or a stable validation error.
 */
export function parseMutationConfig(
  input: unknown,
): MutationHarnessConfigResult {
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
  const setups = parseSetups(input.setups);
  if (typeof setups === "string") {
    return error(setups);
  }
  return {
    kind: "ok",
    config: {
      schemaVersion: 3,
      ...(image.image === undefined ? {} : { image: image.image }),
      ...(coverage === undefined ? {} : { coverage }),
      setups,
    },
  };
}

/**
 * Resolve one named setup from a validated configuration file.
 *
 * @param config The validated configuration file.
 * @param name Setup name; defaults to `default`.
 * @returns The resolved setup configuration or an unknown-setup error.
 */
export function selectMutationSetup(
  config: MutationHarnessConfig,
  name = "default",
): MutationConfigResult {
  const setup = Object.hasOwn(config.setups, name)
    ? config.setups[name]
    : undefined;
  if (setup === undefined) {
    return { kind: "error", message: `unknown mutation setup: ${name}` };
  }
  return {
    kind: "ok",
    config: {
      schemaVersion: 3,
      setup: name,
      ...(config.image === undefined ? {} : { image: config.image }),
      ...(config.coverage === undefined ? {} : { coverage: config.coverage }),
      ...(setup.stryker === undefined ? {} : { stryker: setup.stryker }),
      ...(setup.dotnet === undefined ? {} : { dotnet: setup.dotnet }),
    },
  };
}

/**
 * Parse and validate mutation configuration JSON text.
 *
 * @param text The config file's text.
 * @returns The validated config or a stable JSON/validation error.
 */
export function parseMutationConfigText(
  text: string,
): MutationHarnessConfigResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    return error(`invalid mutation config JSON: ${String(cause)}`);
  }
  return parseMutationConfig(parsed);
}
