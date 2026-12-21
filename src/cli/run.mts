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
  type MutationConfig,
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
    "  validate-config [--config <path>]",
    "  audit [--config <path>] [--force|-f]",
    "  dry [--config <path>]",
    "  summary [--config <path>]",
    "  baseline [--config <path>]",
    "  compare <before.json|before.csv> <after.json|after.csv> [out-dir]",
    "",
    `  --config defaults to ${DEFAULT_CONFIG_PATH}`,
    "  --help, -h print this message",
    "",
  ].join("\n");
}

interface ParsedOptions {
  readonly kind: "help" | "run";
  readonly configPath?: string;
  readonly remaining: readonly string[];
}

type OptionResult =
  ParsedOptions | { readonly kind: "error"; readonly message: string };

type ConfigArg =
  | { readonly kind: "none" }
  | { readonly kind: "error" }
  | { readonly kind: "ok"; readonly value: string; readonly consumed: number };

function readConfigArg(
  args: readonly string[],
  index: number,
  arg: string,
): ConfigArg {
  if (arg === "--config") {
    const value = args[index + 1];
    return value === undefined
      ? { kind: "error" }
      : { kind: "ok", value, consumed: 2 };
  }
  if (!arg.startsWith("--config=")) {
    return { kind: "none" };
  }
  const value = arg.slice("--config=".length);
  return value === "" ? { kind: "error" } : { kind: "ok", value, consumed: 1 };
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
  const config = readConfigArg(args, index, arg);
  if (config.kind === "error") {
    return { kind: "error", message: "--config requires a path" };
  }
  if (config.kind === "ok") {
    return { kind: "config", value: config.value, consumed: config.consumed };
  }
  if (subcommand === "audit" && (arg === "--force" || arg === "-f")) {
    return { kind: "force" };
  }
  return { kind: "error", message: `unknown argument: ${arg}` };
}

function parseOptions(
  subcommand: ConfigCommand,
  args: readonly string[],
): OptionResult {
  let configPath: string | undefined;
  const remaining: string[] = [];
  let index = 0;
  while (index < args.length) {
    const token = parseToken(subcommand, args, index);
    if (token.kind === "help") {
      return { kind: "help", remaining: [] };
    }
    if (token.kind === "error") {
      return token;
    }
    if (token.kind === "config") {
      configPath = token.value;
      index += token.consumed;
      continue;
    }
    remaining.push("--force");
    index += 1;
  }
  return {
    kind: "run",
    ...(configPath === undefined ? {} : { configPath }),
    remaining,
  };
}

function resolvePath(root: string, path: string): string {
  return path.startsWith("/") ? path : repoPath(root, path);
}

type LoadConfigResult =
  | { readonly kind: "ok"; readonly config: MutationConfig }
  | { readonly kind: "error"; readonly message: string };

function loadValidatedConfig(
  ports: CliPorts,
  root: string,
  subcommand: ConfigCommand,
  configPath: string,
): LoadConfigResult {
  const loaded = loadConfig(ports, configPath);
  if (loaded.kind === "error") {
    return loaded;
  }
  const referenceError = referenceErrorFor(
    subcommand,
    ports,
    root,
    loaded.config,
  );
  return referenceError === null
    ? loaded
    : { kind: "error", message: referenceError };
}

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

function referenceErrorFor(
  subcommand: ConfigCommand,
  ports: CliPorts,
  root: string,
  config: MutationConfig,
): string | null {
  if (!REFERENCE_VALIDATED_COMMANDS.has(subcommand)) {
    return null;
  }
  return validateMutationConfigReferences(config, {
    root,
    exists: (path) => ports.fs.exists(path),
    readFile: (path) => ports.fs.readFile(path),
  });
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
  const root = ports.process.cwd();
  const configPath = resolvePath(
    root,
    options.configPath ?? DEFAULT_CONFIG_PATH,
  );
  const loaded = loadValidatedConfig(ports, root, subcommand, configPath);
  if (loaded.kind === "error") {
    return fail(ports, loaded.message);
  }
  return dispatchConfigCommand(
    subcommand,
    ports,
    root,
    loaded.config,
    options.remaining,
  );
}
