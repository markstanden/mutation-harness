// core/mutation-config-references.mts — repo-aware validation for schema v2
// consumer configs: repository-contained paths, existing config files and
// `.defined.json` coverage-command alignment, over injected file effects.

import type { MutationConfig } from "./mutation-config.mts";

/** Filesystem effects needed to validate repo references. */
export interface MutationReferenceIo {
  /** Repository root path. */
  readonly root: string;
  /** True when a path exists. */
  readonly exists: (path: string) => boolean;
  /** Read a file as UTF-8. */
  readonly readFile: (path: string) => string;
}

function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }
  return value.slice(0, end);
}

function isRepoRelative(path: string): boolean {
  return !path.startsWith("/") && !path.split("/").includes("..");
}

function repoPath(root: string, relativePath: string): string {
  if (relativePath === ".") {
    return root;
  }
  return `${stripTrailingSlashes(root)}/${relativePath}`;
}

function missingPath(
  io: MutationReferenceIo,
  relativePath: string,
  label: string,
  missingMessage: string,
): string | null {
  if (!isRepoRelative(relativePath)) {
    return `${label} must stay inside the repository`;
  }
  if (!io.exists(repoPath(io.root, relativePath))) {
    return missingMessage;
  }
  return null;
}

function definedCoverageCommand(defined: unknown): unknown {
  if (typeof defined !== "object" || defined === null) {
    return undefined;
  }
  const coverage = (defined as Record<string, unknown>).coverage;
  if (typeof coverage !== "object" || coverage === null) {
    return undefined;
  }
  const node = (coverage as Record<string, unknown>).node;
  if (typeof node !== "object" || node === null) {
    return undefined;
  }
  return (node as Record<string, unknown>).command;
}

function coverageAlignmentError(
  config: MutationConfig,
  io: MutationReferenceIo,
): string | null {
  if (config.coverage === undefined) {
    return null;
  }
  const definedPath = repoPath(io.root, ".defined.json");
  if (!io.exists(definedPath)) {
    return null;
  }
  let defined: unknown;
  try {
    defined = JSON.parse(io.readFile(definedPath));
  } catch (cause) {
    return `invalid .defined.json: ${String(cause)}`;
  }
  if (definedCoverageCommand(defined) !== config.coverage.command) {
    return "coverage.command must match .defined.json coverage.node.command";
  }
  return null;
}

function strykerReferenceError(
  config: MutationConfig,
  io: MutationReferenceIo,
): string | null {
  const stryker = config.stryker;
  if (stryker === undefined) {
    return null;
  }
  const cwdError = missingPath(
    io,
    stryker.cwd,
    "stryker.cwd",
    `missing stryker.cwd path ${stryker.cwd}`,
  );
  if (cwdError !== null) {
    return cwdError;
  }
  if (stryker.vitestConfigFile === undefined) {
    return null;
  }
  return missingPath(
    io,
    stryker.vitestConfigFile,
    "stryker.vitestConfigFile",
    `missing vitest config file ${stryker.vitestConfigFile}`,
  );
}

function dotNetReferenceError(
  config: MutationConfig,
  io: MutationReferenceIo,
): string | null {
  for (const [index, target] of (config.dotnet ?? []).entries()) {
    const targetError = missingPath(
      io,
      target.testProjectDir,
      `dotnet[${index}].testProjectDir`,
      `missing dotnet testProjectDir ${target.testProjectDir}`,
    );
    if (targetError !== null) {
      return targetError;
    }
  }
  return null;
}

/**
 * Validate repo-relative references and `.defined.json` coverage alignment.
 *
 * @param config The validated schema v2 config.
 * @param io Repository root and filesystem effects.
 * @returns Null when valid, otherwise a stable diagnostic.
 */
export function validateMutationConfigReferences(
  config: MutationConfig,
  io: MutationReferenceIo,
): string | null {
  const coverageError = coverageAlignmentError(config, io);
  if (coverageError !== null) {
    return coverageError;
  }
  const strykerError = strykerReferenceError(config, io);
  if (strykerError !== null) {
    return strykerError;
  }
  return dotNetReferenceError(config, io);
}
