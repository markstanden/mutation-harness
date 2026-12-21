// core/mutation-audit.mts — pure full-audit and dry-run orchestration over
// injected effects. Tests pin concurrency validation, step order, fixed shell
// paths, diagnostics and fail-fast propagation without running Stryker.

import {
  commandFailureMessage,
  repoPath,
  runBaseline,
  runCoverage,
  runSummary,
  type MutationCommandRunner,
  type ReportIo,
} from "./mutation-commands.mts";
import type { MutationConfig } from "./mutation-config.mts";
import {
  DEFAULT_MUTATION_CONCURRENCY,
  parseMutationConcurrency,
} from "./mutation-concurrency.mts";
import {
  buildStrykerJsConfig,
  dotNetConfigPath,
  renderDotNetConfig,
  renderStrykerJsConfigModule,
  selectTestFiles,
  setupArtefactDir,
  setupRunLogPath,
  setupStrykerConfigPath,
  STRYKER_CORE_SCRIPT,
} from "./mutation-stryker-config.mts";

/** Fixed shell path for coverage and dry-run commands. */
export const SHELL_PATH = "/bin/sh";

/** Fixed bash path for pipefail-protected StrykerJS teeing. */
export const BASH_PATH = "/bin/bash";

/** Fixed git path for tap test selection. */
export const GIT_PATH = "/usr/bin/git";

/** Injected effects for the full audit and dry-run entry points. */
export interface MutationAuditEnvironment {
  /** Repository root the audit commands run from. */
  root: string;
  /** Validated consumer mutation configuration. */
  config: MutationConfig;
  /** Arguments after the subcommand. */
  args: readonly string[];
  /** Environment passed to child commands. */
  env: NodeJS.ProcessEnv;
  /** Command runner. */
  runner: MutationCommandRunner;
  /** Create a directory on the host. */
  mkdir: (path: string) => void;
  /** True when a path exists. */
  exists: (path: string) => boolean;
  /** Read a file as UTF-8. */
  readFile: (path: string) => string;
  /** Write a file as UTF-8. */
  writeFile: (path: string, content: string) => void;
  /** Copy one file. */
  copyFile: (from: string, to: string) => void;
  /** Standard output stream. */
  stdout: { write: (chunk: string) => void };
  /** Standard error stream. */
  stderr: { write: (chunk: string) => void };
}

/** The audit subcommand usage text. */
export function mutationAuditUsage(): string {
  return (
    `usage: mutation-harness audit [--force] [--config <path>] [--setup <name>]\n` +
    `       mutation-harness dry [--config <path>] [--setup <name>]\n` +
    `MUTATION_CONCURRENCY sets Stryker workers (default ${DEFAULT_MUTATION_CONCURRENCY}).\n`
  );
}

/** Quote one shell argument safely. */
function shellQuote(value: string): string {
  const escapedSingleQuote = String.raw`'\''`;
  return `'${value.replaceAll("'", escapedSingleQuote)}'`;
}

function parseAuditArgs(
  args: readonly string[],
):
  | { readonly kind: "help" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "run"; readonly force: boolean } {
  let force = false;
  for (const arg of args) {
    if (arg === "--help" || arg === "-h") {
      return { kind: "help" };
    }
    if (arg === "--force" || arg === "-f") {
      force = true;
      continue;
    }
    return { kind: "error", message: `unknown argument: ${arg}` };
  }
  return { kind: "run", force };
}

function strykerCwd(root: string, cwd: string): string {
  return cwd === "." ? root : repoPath(root, cwd);
}

function reportIo(environment: MutationAuditEnvironment): ReportIo {
  return {
    root: environment.root,
    config: environment.config,
    readFile: environment.readFile,
    exists: environment.exists,
    error: (line) => environment.stderr.write(`${line}\n`),
    mkdir: environment.mkdir,
    writeFile: environment.writeFile,
    log: (line) => environment.stdout.write(`${line}\n`),
  };
}

function auditStepFailed(
  environment: MutationAuditEnvironment,
  label: string,
  status: number,
): number {
  environment.stderr.write(
    `mutation audit step failed: ${label} (status ${status})\n`,
  );
  return status;
}

function runCoverageStep(
  environment: MutationAuditEnvironment,
  concurrency: number,
): number {
  const io = {
    ...reportIo(environment),
    copyFile: environment.copyFile,
    runCommand: (command: string, cwd: string) =>
      environment.runner(SHELL_PATH, ["-c", command], {
        cwd,
        env: { ...environment.env, MUTATION_CONCURRENCY: String(concurrency) },
        stream: true,
      }),
  };
  const status = runCoverage(io);
  return status === 0 ? 0 : auditStepFailed(environment, "coverage", status);
}

function runDotNetTargets(
  environment: MutationAuditEnvironment,
  targets: readonly NonNullable<MutationConfig["dotnet"]>[number][],
  concurrency: number,
): number {
  const childEnv = {
    ...environment.env,
    MUTATION_CONCURRENCY: String(concurrency),
  };
  const restore = environment.runner("dotnet", ["tool", "restore"], {
    cwd: environment.root,
    env: childEnv,
    stream: true,
  });
  if (restore.status !== 0) {
    environment.stderr.write(
      commandFailureMessage("dotnet tool restore", restore),
    );
    return auditStepFailed(environment, "dotnet tool restore", restore.status);
  }
  for (const target of targets) {
    environment.stdout.write(`Running ${target.name} Stryker.NET audit...\n`);
    const configPath = repoPath(
      environment.root,
      dotNetConfigPath(environment.config.setup, target.name),
    );
    environment.writeFile(configPath, renderDotNetConfig(target.strykerConfig));
    const result = environment.runner(
      "dotnet",
      [
        "stryker",
        "--config-file",
        configPath,
        "--output",
        repoPath(
          environment.root,
          `${setupArtefactDir(environment.config.setup)}/${target.name.toLowerCase()}`,
        ),
        "--concurrency",
        String(concurrency),
      ],
      {
        cwd: repoPath(environment.root, target.testProjectDir),
        env: childEnv,
        stream: true,
      },
    );
    if (result.status !== 0) {
      environment.stderr.write(
        commandFailureMessage(`dotnet stryker ${target.name}`, result),
      );
      return auditStepFailed(
        environment,
        `dotnet ${target.name}`,
        result.status,
      );
    }
  }
  return 0;
}

type StrykerConfigPathResult =
  | { readonly kind: "ok"; readonly path: string }
  | { readonly kind: "error"; readonly status: number };

type TestSelectionResult =
  | { readonly kind: "ok"; readonly files: readonly string[] }
  | { readonly kind: "error"; readonly status: number };

function selectTapTestFiles(
  environment: MutationAuditEnvironment,
  stryker: NonNullable<MutationConfig["stryker"]>,
): TestSelectionResult {
  const result = environment.runner(
    GIT_PATH,
    [
      "ls-files",
      "-co",
      "--exclude-standard",
      ...(stryker.testGlobs as readonly string[]),
    ],
    {
      cwd: environment.root,
      env: environment.env,
      stream: false,
    },
  );
  if (result.status !== 0) {
    environment.stderr.write(commandFailureMessage("git ls-files", result));
    return { kind: "error", status: result.status };
  }
  const excluded = new Set(Object.keys(stryker.excludedTests ?? {}));
  return { kind: "ok", files: selectTestFiles(result.stdout, excluded) };
}

function writeGeneratedStrykerConfig(
  environment: MutationAuditEnvironment,
  stryker: NonNullable<MutationConfig["stryker"]>,
  concurrency: number,
): StrykerConfigPathResult {
  let testFiles: readonly string[] = [];
  if (stryker.runner === "tap") {
    const selection = selectTapTestFiles(environment, stryker);
    if (selection.kind === "error") {
      return selection;
    }
    testFiles = selection.files;
  }
  const config = buildStrykerJsConfig(stryker, {
    root: environment.root,
    setup: environment.config.setup,
    concurrency,
    testFiles,
  });
  const path = repoPath(
    environment.root,
    setupStrykerConfigPath(environment.config.setup),
  );
  environment.writeFile(path, renderStrykerJsConfigModule(config));
  return { kind: "ok", path };
}

function strykerCommandLine(
  configPath: string,
  extraArgs: readonly string[],
): string {
  return [
    "node",
    shellQuote(STRYKER_CORE_SCRIPT),
    "run",
    shellQuote(configPath),
    ...extraArgs.map(shellQuote),
  ].join(" ");
}

function shellCommandForAudit(
  environment: MutationAuditEnvironment,
  configPath: string,
  extraArgs: readonly string[],
): string {
  const command = strykerCommandLine(configPath, extraArgs);
  const logPath = repoPath(
    environment.root,
    setupRunLogPath(environment.config.setup),
  );
  return `${command} 2>&1 | tee ${shellQuote(logPath)}`;
}

function runStrykerStep(
  environment: MutationAuditEnvironment,
  stryker: NonNullable<MutationConfig["stryker"]>,
  concurrency: number,
  extraArgs: readonly string[],
): number {
  const generated = writeGeneratedStrykerConfig(
    environment,
    stryker,
    concurrency,
  );
  if (generated.kind === "error") {
    return generated.status;
  }
  const result = environment.runner(
    BASH_PATH,
    [
      "-o",
      "pipefail",
      "-c",
      shellCommandForAudit(environment, generated.path, extraArgs),
    ],
    {
      cwd: strykerCwd(environment.root, stryker.cwd),
      env: {
        ...environment.env,
        MUTATION_CONCURRENCY: String(concurrency),
      },
      stream: true,
    },
  );
  if (result.status !== 0) {
    environment.stderr.write(commandFailureMessage("StrykerJS audit", result));
    return auditStepFailed(environment, "StrykerJS", result.status);
  }
  return 0;
}

function runReportStep(
  environment: MutationAuditEnvironment,
  label: string,
  step: (io: ReportIo) => number,
): number {
  const status = step(reportIo(environment));
  return status === 0 ? 0 : auditStepFailed(environment, label, status);
}

/**
 * Run the full mutation audit: fresh coverage, .NET targets, StrykerJS with
 * its log teed, then summary and baseline regeneration, stopping on the first
 * failure.
 *
 * @param environment The repository, validated config, arguments and effects.
 * @returns Zero on success, two on a usage or concurrency error, or the failed step's status.
 */
export function runMutationAuditCli(
  environment: MutationAuditEnvironment,
): number {
  const command = parseAuditArgs(environment.args);
  if (command.kind === "help") {
    environment.stdout.write(mutationAuditUsage());
    return 0;
  }
  if (command.kind === "error") {
    environment.stderr.write(`${command.message}\n${mutationAuditUsage()}`);
    return 2;
  }
  const concurrency = parseMutationConcurrency(
    environment.env.MUTATION_CONCURRENCY,
  );
  if (concurrency.kind === "error") {
    environment.stderr.write(`${concurrency.message}\n`);
    return 2;
  }

  environment.mkdir(
    repoPath(environment.root, setupArtefactDir(environment.config.setup)),
  );

  const dotnetTargets = environment.config.dotnet ?? [];
  const stryker = environment.config.stryker;
  const steps: readonly { label: string; run: () => number }[] = [
    ...(environment.config.coverage === undefined
      ? []
      : [
          {
            label: "coverage",
            run: () => runCoverageStep(environment, concurrency.concurrency),
          },
        ]),
    ...(dotnetTargets.length === 0
      ? []
      : [
          {
            label: "dotnet",
            run: () =>
              runDotNetTargets(
                environment,
                dotnetTargets,
                concurrency.concurrency,
              ),
          },
        ]),
    ...(stryker === undefined
      ? []
      : [
          {
            label: "StrykerJS",
            run: () =>
              runStrykerStep(
                environment,
                stryker,
                concurrency.concurrency,
                command.force ? ["--force"] : [],
              ),
          },
        ]),
    {
      label: "summary",
      run: () => runReportStep(environment, "summary", (io) => runSummary(io)),
    },
    {
      label: "baseline",
      run: () =>
        runReportStep(environment, "baseline", (io) => runBaseline(io)),
    },
  ];
  for (const step of steps) {
    const status = step.run();
    if (status !== 0) {
      return status;
    }
  }
  return 0;
}

function parseDryArgs(
  args: readonly string[],
):
  | { readonly kind: "help" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "run" } {
  const [arg] = args;
  if (arg === undefined) {
    return { kind: "run" };
  }
  if (arg === "--help" || arg === "-h") {
    return { kind: "help" };
  }
  return { kind: "error", message: `unknown argument: ${arg}` };
}

/**
 * Run only the configured StrykerJS dry command.
 *
 * @param environment The repository, validated config, arguments and effects.
 * @returns Zero on success, two on usage/concurrency/missing StrykerJS, or the command status.
 */
export function runMutationDryCli(
  environment: MutationAuditEnvironment,
): number {
  const command = parseDryArgs(environment.args);
  if (command.kind === "help") {
    environment.stdout.write(mutationAuditUsage());
    return 0;
  }
  if (command.kind === "error") {
    environment.stderr.write(`${command.message}\n${mutationAuditUsage()}`);
    return 2;
  }
  const stryker = environment.config.stryker;
  if (stryker === undefined) {
    environment.stderr.write("no stryker audit configured for dry run\n");
    return 2;
  }
  const concurrency = parseMutationConcurrency(
    environment.env.MUTATION_CONCURRENCY,
  );
  if (concurrency.kind === "error") {
    environment.stderr.write(`${concurrency.message}\n`);
    return 2;
  }
  environment.mkdir(
    repoPath(environment.root, setupArtefactDir(environment.config.setup)),
  );
  const generated = writeGeneratedStrykerConfig(
    environment,
    stryker,
    concurrency.concurrency,
  );
  if (generated.kind === "error") {
    return generated.status;
  }
  const shellCommand = strykerCommandLine(generated.path, ["--dryRunOnly"]);
  const result = environment.runner(SHELL_PATH, ["-c", shellCommand], {
    cwd: strykerCwd(environment.root, stryker.cwd),
    env: {
      ...environment.env,
      MUTATION_CONCURRENCY: String(concurrency.concurrency),
    },
    stream: true,
  });
  if (result.status !== 0) {
    environment.stderr.write(
      commandFailureMessage("StrykerJS dry run", result),
    );
    return result.status;
  }
  return 0;
}
