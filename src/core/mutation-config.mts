// core/mutation-config.mts — schema validation for consumer mutation configs.
//
// Consumers own scope, exclusions, runner pins and baselines. The engine owns
// only the fixed config shape and artefact paths.

/** Default StrykerJS arguments for a clean audit. */
export const DEFAULT_FORCE_ARGS: readonly string[] = ["--force"];

/** Default StrykerJS arguments for a dry run. */
export const DEFAULT_DRY_ARGS: readonly string[] = ["--dryRunOnly"];

/** Coverage step configuration: one shell command from the repo root. */
export interface MutationConfigCoverage {
  /** Command that writes `coverage/lcov.info` from the repo root. */
  readonly command: string;
}

/** StrykerJS audit configuration. */
export interface MutationConfigStryker {
  /** Working directory the Stryker command runs from. */
  readonly cwd: string;
  /** Shell command that runs StrykerJS. */
  readonly command: string;
  /** Repo-relative JSON report path written by StrykerJS. */
  readonly report: string;
  /** Arguments appended for a clean/forced audit. */
  readonly forceArgs: readonly string[];
  /** Arguments appended for a dry run. */
  readonly dryArgs: readonly string[];
}

/** One Stryker.NET target. */
export interface MutationConfigDotNetTarget {
  /** Short label used in baseline output and output directory naming. */
  readonly name: string;
  /** Directory containing the test project Stryker.NET runs from. */
  readonly testProjectDir: string;
  /** Path to the Stryker.NET config file. */
  readonly configPath: string;
}

/** Validated consumer mutation configuration. */
export interface MutationConfig {
  /** Schema version; only version 1 is supported. */
  readonly schemaVersion: 1;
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

function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) && value.every((entry) => typeof entry === "string")
  );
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

function parseStrykerArgs(
  value: unknown,
  field: string,
  fallback: readonly string[],
): readonly string[] | string {
  if (value === undefined) {
    return fallback;
  }
  if (!isStringArray(value)) {
    return `stryker.${field} must be an array of strings`;
  }
  return [...value];
}

function parseStryker(value: unknown): MutationConfigStryker | string {
  if (!isRecord(value)) {
    return "stryker must be an object";
  }
  if (!isNonEmptyString(value.cwd)) {
    return "stryker.cwd must be a non-empty string";
  }
  if (!isNonEmptyString(value.command)) {
    return "stryker.command must be a non-empty string";
  }
  if (!isNonEmptyString(value.report)) {
    return "stryker.report must be a non-empty string";
  }
  const forceArgs = parseStrykerArgs(
    value.forceArgs,
    "forceArgs",
    DEFAULT_FORCE_ARGS,
  );
  if (typeof forceArgs === "string") {
    return forceArgs;
  }
  const dryArgs = parseStrykerArgs(value.dryArgs, "dryArgs", DEFAULT_DRY_ARGS);
  if (typeof dryArgs === "string") {
    return dryArgs;
  }
  return {
    cwd: value.cwd,
    command: value.command,
    report: value.report,
    forceArgs,
    dryArgs,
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
  if (!isNonEmptyString(value.configPath)) {
    return `dotnet[${index}].configPath must be a non-empty string`;
  }
  return {
    name: value.name,
    testProjectDir: value.testProjectDir,
    configPath: value.configPath,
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

function parseOptionalCoverage(
  value: unknown,
): MutationConfigCoverage | undefined | string {
  return value === undefined ? undefined : parseCoverage(value);
}

function parseOptionalStryker(
  value: unknown,
): MutationConfigStryker | undefined | string {
  return value === undefined ? undefined : parseStryker(value);
}

function parseOptionalDotNet(
  value: unknown,
): readonly MutationConfigDotNetTarget[] | undefined | string {
  return value === undefined ? undefined : parseDotNet(value);
}

interface MutableConfig {
  schemaVersion: 1;
  image?: string;
  coverage?: MutationConfigCoverage;
  stryker?: MutationConfigStryker;
  dotnet?: readonly MutationConfigDotNetTarget[];
}

function buildConfig(
  image: string | undefined,
  coverage: MutationConfigCoverage | undefined,
  stryker: MutationConfigStryker | undefined,
  dotnet: readonly MutationConfigDotNetTarget[] | undefined,
): MutationConfig {
  const config: MutableConfig = { schemaVersion: 1 };
  if (image !== undefined) {
    config.image = image;
  }
  if (coverage !== undefined) {
    config.coverage = coverage;
  }
  if (stryker !== undefined) {
    config.stryker = stryker;
  }
  if (dotnet !== undefined) {
    config.dotnet = dotnet;
  }
  return config;
}

function checkSchemaVersion(input: Record<string, unknown>): string | null {
  if (!("schemaVersion" in input)) {
    return "mutation config requires schemaVersion: 1";
  }
  if (input.schemaVersion !== 1) {
    return `unsupported mutation config schemaVersion: ${String(input.schemaVersion)} (expected 1)`;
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
  const coverage = parseOptionalCoverage(input.coverage);
  if (typeof coverage === "string") {
    return error(coverage);
  }
  const stryker = parseOptionalStryker(input.stryker);
  if (typeof stryker === "string") {
    return error(stryker);
  }
  const dotnet = parseOptionalDotNet(input.dotnet);
  if (typeof dotnet === "string") {
    return error(dotnet);
  }
  return {
    kind: "ok",
    config: buildConfig(image.image, coverage, stryker, dotnet),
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
