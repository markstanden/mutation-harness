// cli/run.mts — command-line parsing and wiring over injected adapters.

import type { EnvPort } from "../adapters/env.mts";
import type { FileSystemPort } from "../adapters/fs.mts";
import type { ProcessPort } from "../adapters/process.mts";
import type { SubprocessPort } from "../adapters/subprocess.mts";
import {
  runMutationAuditCli,
  runMutationDryCli,
  type MutationAuditEnvironment,
} from "../core/mutation-audit.mts";
import {
  repoPath,
  runBaseline,
  runCompare,
  runSummary,
  type CompareIo,
  type ReportIo,
} from "../core/mutation-commands.mts";
import {
  parseMutationConfigText,
  selectMutationSetup,
  type MutationConfig,
  type MutationHarnessConfig,
} from "../core/mutation-config.mts";
import { validateMutationConfigReferences } from "../core/mutation-config-references.mts";

/** Default consumer config path from the repository root. */
export const DEFAULT_CONFIG_PATH =
  "tools/mutation/mutation-harness.config.json";

/** Injected capabilities for the CLI. */
export interface CliPorts {
  /** Filesystem effects. */
  readonly fs: FileSystemPort;
  /** Environment effects. */
  readonly env: EnvPort;
  /** Process effects. */
  readonly process: ProcessPort;
  /** Subprocess effects. */
  readonly subprocess: SubprocessPort;
}

type ConfigCommand =
  "validate-config" | "audit" | "dry" | "summary" | "baseline";

const CONFIG_COMMANDS: ReadonlySet<string> = new Set([
  "validate-config",
  "audit",
  "dry",
  "summary",
  "baseline",
]);

const REFERENCE_VALIDATED_COMMANDS: ReadonlySet<string> = new Set([
  "validate-config",
  "audit",
  "dry",
]);

function isConfigCommand(value: string): value is ConfigCommand {
  return CONFIG_COMMANDS.has(value);
}

/** The CLI usage text. */
export function cliUsage(): string {
  return [
    "usage: mutation-harness <command> [options]",
    "",
    "  validate-config [--config <path>] [--setup <name>]",
    "  audit [--config <path>] [--setup <name>] [--force|-f]",
    "  dry [--config <path>] [--setup <name>]",
    "  summary [--config <path>] [--setup <name>]",
    "  baseline [--config <path>] [--setup <name>]",
    "  compare <before.json|before.csv> <after.json|after.csv> [out-dir]",
    "",
    `  --config defaults to ${DEFAULT_CONFIG_PATH}`,
    "  --help, -h print this message",
    "",
  ].join("\n");
}

type ParsedOptions =
  | { readonly kind: "help"; readonly remaining: readonly string[] }
  | {
      readonly kind: "run";
      readonly configPath?: string;
      readonly setup?: string;
      readonly remaining: readonly string[];
    };

type OptionResult =
  ParsedOptions | { readonly kind: "error"; readonly message: string };

type ValueArg =
  | { readonly kind: "none" }
  | { readonly kind: "error" }
  | { readonly kind: "ok"; readonly value: string; readonly consumed: number };

function readFlagValue(
  args: readonly string[],
  index: number,
  arg: string,
  flag: string,
): ValueArg {
  if (arg === flag) {
    const value = args[index + 1];
    return value === undefined
      ? { kind: "error" }
      : { kind: "ok", value, consumed: 2 };
  }
  if (!arg.startsWith(`${flag}=`)) {
    return { kind: "none" };
  }
  const value = arg.slice(flag.length + 1);
  return value === "" ? { kind: "error" } : { kind: "ok", value, consumed: 1 };
}

type RunOptions = Extract<OptionResult, { readonly kind: "run" }>;

function executeConfigCommand(
  subcommand: ConfigCommand,
  options: RunOptions,
  ports: CliPorts,
): number {
  const root = ports.process.cwd();
  const configPath = resolvePath(
    root,
    options.configPath ?? DEFAULT_CONFIG_PATH,
  );
  const loaded = loadConfig(ports, configPath);
  if (loaded.kind === "error") {
    return fail(ports, loaded.message);
  }
  const resolved = resolveConfigForCommand(
    subcommand,
    loaded.config,
    ports,
    root,
    options.setup,
  );
  if (resolved.kind === "error") {
    return fail(ports, resolved.message);
  }
  return dispatchConfigCommand(
    subcommand,
    ports,
    root,
    resolved.config,
    options.remaining,
  );
}

function isHelpArg(arg: string): boolean {
  return arg === "--help" || arg === "-h";
}

type ParsedToken =
  | { readonly kind: "help" }
  | { readonly kind: "error"; readonly message: string }
  | {
      readonly kind: "config";
      readonly value: string;
      readonly consumed: number;
    }
  | {
      readonly kind: "setup";
      readonly value: string;
      readonly consumed: number;
    }
  | { readonly kind: "force" };

function parseToken(
  subcommand: ConfigCommand,
  args: readonly string[],
  index: number,
): ParsedToken {
  const arg = args[index] as string;
  if (isHelpArg(arg)) {
    return { kind: "help" };
  }
  const config = readFlagValue(args, index, arg, "--config");
  if (config.kind === "error") {
    return { kind: "error", message: "--config requires a path" };
  }
  if (config.kind === "ok") {
    return { kind: "config", value: config.value, consumed: config.consumed };
  }
  const setup = readFlagValue(args, index, arg, "--setup");
  if (setup.kind === "error") {
    return { kind: "error", message: "--setup requires a name" };
  }
  if (setup.kind === "ok") {
    return { kind: "setup", value: setup.value, consumed: setup.consumed };
  }
  if (subcommand === "audit" && (arg === "--force" || arg === "-f")) {
    return { kind: "force" };
  }
  return { kind: "error", message: `unknown argument: ${arg}` };
}

function applyOptionToken(
  token: Exclude<ParsedToken, { readonly kind: "help" | "error" }>,
  options: { configPath?: string; setup?: string; remaining: string[] },
): number {
  if (token.kind === "config") {
    options.configPath = token.value;
    return token.consumed;
  }
  if (token.kind === "setup") {
    options.setup = token.value;
    return token.consumed;
  }
  options.remaining.push("--force");
  return 1;
}

function parseOptions(
  subcommand: ConfigCommand,
  args: readonly string[],
): OptionResult {
  const options: {
    configPath?: string;
    setup?: string;
    remaining: string[];
  } = { remaining: [] };
  let index = 0;
  while (index < args.length) {
    const token = parseToken(subcommand, args, index);
    if (token.kind === "help") {
      return { kind: "help", remaining: [] };
    }
    if (token.kind === "error") {
      return token;
    }
    index += applyOptionToken(token, options);
  }
  return {
    kind: "run",
    ...(options.configPath === undefined
      ? {}
      : { configPath: options.configPath }),
    ...(options.setup === undefined ? {} : { setup: options.setup }),
    remaining: options.remaining,
  };
}

function resolvePath(root: string, path: string): string {
  return path.startsWith("/") ? path : repoPath(root, path);
}

type LoadConfigResult =
  | { readonly kind: "ok"; readonly config: MutationHarnessConfig }
  | { readonly kind: "error"; readonly message: string };

function loadConfig(ports: CliPorts, configPath: string): LoadConfigResult {
  if (!ports.fs.exists(configPath)) {
    return {
      kind: "error",
      message: `Missing mutation config ${configPath}`,
    };
  }
  let text: string;
  try {
    text = ports.fs.readFile(configPath);
  } catch (error) {
    return {
      kind: "error",
      message: `Failed to read mutation config ${configPath}: ${String(error)}`,
    };
  }
  const parsed = parseMutationConfigText(text);
  return parsed.kind === "error"
    ? { kind: "error", message: parsed.message }
    : { kind: "ok", config: parsed.config };
}

function auditEnvironment(
  ports: CliPorts,
  root: string,
  config: MutationConfig,
  args: readonly string[],
): MutationAuditEnvironment {
  return {
    root,
    config,
    args,
    env: ports.env.snapshot(),
    runner: (command, commandArgs, options) =>
      ports.subprocess.run(command, commandArgs, options),
    mkdir: (path) => ports.fs.mkdir(path),
    exists: (path) => ports.fs.exists(path),
    readFile: (path) => ports.fs.readFile(path),
    writeFile: (path, content) => ports.fs.writeFile(path, content),
    copyFile: (from, to) => ports.fs.copyFile(from, to),
    stdout: { write: (chunk) => ports.process.writeStdout(chunk) },
    stderr: { write: (chunk) => ports.process.writeStderr(chunk) },
  };
}

function reportIo(
  ports: CliPorts,
  root: string,
  config: MutationConfig,
): ReportIo {
  return {
    root,
    config,
    exists: (path) => ports.fs.exists(path),
    readFile: (path) => ports.fs.readFile(path),
    error: (line) => ports.process.writeStderr(`${line}\n`),
    mkdir: (path) => ports.fs.mkdir(path),
    writeFile: (path, content) => ports.fs.writeFile(path, content),
    log: (line) => ports.process.writeStdout(`${line}\n`),
  };
}

function compareIo(ports: CliPorts, argv: readonly string[]): CompareIo {
  return {
    argv,
    exists: (path) => ports.fs.exists(path),
    readFile: (path) => ports.fs.readFile(path),
    error: (line) => ports.process.writeStderr(`${line}\n`),
    mkdir: (path) => ports.fs.mkdir(path),
    writeFile: (path, content) => ports.fs.writeFile(path, content),
    log: (line) => ports.process.writeStdout(`${line}\n`),
  };
}

function fail(ports: CliPorts, message: string): number {
  ports.process.writeStderr(`${message}\n`);
  return 2;
}

function validateReferences(
  ports: CliPorts,
  root: string,
  config: MutationConfig,
): string | null {
  return validateMutationConfigReferences(config, {
    root,
    exists: (path) => ports.fs.exists(path),
    readFile: (path) => ports.fs.readFile(path),
  });
}

type SelectedConfigResult =
  | { readonly kind: "ok"; readonly config: MutationConfig }
  | { readonly kind: "error"; readonly message: string };

function validateAllSetups(
  harness: MutationHarnessConfig,
  ports: CliPorts,
  root: string,
): string | null {
  for (const name of Object.keys(harness.setups)) {
    const selected = selectMutationSetup(harness, name) as {
      readonly kind: "ok";
      readonly config: MutationConfig;
    };
    const referenceError = validateReferences(ports, root, selected.config);
    if (referenceError !== null) {
      return name === "default"
        ? referenceError
        : `setup ${name}: ${referenceError}`;
    }
  }
  return null;
}

function resolveConfigForCommand(
  subcommand: ConfigCommand,
  harness: MutationHarnessConfig,
  ports: CliPorts,
  root: string,
  requested: string | undefined,
): SelectedConfigResult {
  if (subcommand === "validate-config" && requested === undefined) {
    const validationError = validateAllSetups(harness, ports, root);
    return validationError === null
      ? selectMutationSetup(harness)
      : { kind: "error", message: validationError };
  }
  const selected = selectMutationSetup(harness, requested ?? "default");
  if (selected.kind === "error") {
    return selected;
  }
  if (
    subcommand !== "validate-config" &&
    !REFERENCE_VALIDATED_COMMANDS.has(subcommand)
  ) {
    return selected;
  }
  const referenceError = validateReferences(ports, root, selected.config);
  if (referenceError === null) {
    return selected;
  }
  return {
    kind: "error",
    message:
      selected.config.setup === "default"
        ? referenceError
        : `setup ${selected.config.setup}: ${referenceError}`,
  };
}

function dispatchConfigCommand(
  subcommand: ConfigCommand,
  ports: CliPorts,
  root: string,
  config: MutationConfig,
  args: readonly string[],
): number {
  if (subcommand === "validate-config") {
    ports.process.writeStdout('{"status":"ok"}\n');
    return 0;
  }
  if (subcommand === "audit") {
    return runMutationAuditCli(auditEnvironment(ports, root, config, args));
  }
  if (subcommand === "dry") {
    return runMutationDryCli(auditEnvironment(ports, root, config, args));
  }
  if (subcommand === "summary") {
    return runSummary(reportIo(ports, root, config));
  }
  return runBaseline(reportIo(ports, root, config));
}

/**
 * Run one CLI invocation.
 *
 * @param argv Arguments after the executable name.
 * @param ports The filesystem, environment, process and subprocess adapters.
 * @returns Zero on success, two on usage/config/concurrency errors, or a command status.
 */
export function runCli(argv: readonly string[], ports: CliPorts): number {
  if (argv.length === 0) {
    return fail(ports, `missing command\n${cliUsage()}`);
  }
  const subcommand = argv[0] as string;
  const rest = argv.slice(1);
  if (isHelpArg(subcommand)) {
    ports.process.writeStdout(cliUsage());
    return 0;
  }
  if (subcommand === "compare") {
    if (rest.some((arg) => isHelpArg(arg))) {
      ports.process.writeStdout(cliUsage());
      return 0;
    }
    return runCompare(compareIo(ports, rest));
  }
  if (!isConfigCommand(subcommand)) {
    return fail(ports, `unknown command: ${subcommand}\n${cliUsage()}`);
  }
  const options = parseOptions(subcommand, rest);
  if (options.kind === "error") {
    return fail(ports, options.message);
  }
  if (options.kind === "help") {
    ports.process.writeStdout(cliUsage());
    return 0;
  }
  return executeConfigCommand(subcommand, options, ports);
}
