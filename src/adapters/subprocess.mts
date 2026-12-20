// adapters/subprocess.mts — the subprocess capability and its spawnSync adapter.

import { spawnSync } from "node:child_process";

import type {
  MutationCommandOptions,
  MutationCommandResult,
} from "../core/mutation-commands.mts";

/** The subprocess capability the audit orchestrator depends on. */
export interface SubprocessPort {
  /** Run one command and return its status and captured output. */
  run(
    command: string,
    args: readonly string[],
    options?: MutationCommandOptions,
  ): MutationCommandResult;
}

/**
 * Run one command with spawnSync and capture its status and output.
 *
 * @param command The executable or fixed path.
 * @param args Arguments passed in order.
 * @param options Working directory, environment and stream mode.
 * @returns The command status, captured streams and any spawn error.
 */
function runSubprocess(
  command: string,
  args: readonly string[],
  options: MutationCommandOptions = {},
): MutationCommandResult {
  const result = spawnSync(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    stdio: options.stream === true ? "inherit" : "pipe",
    encoding: "utf8",
  });
  if (result.error !== undefined) {
    return {
      status: 1,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
      error: result.error.message,
    };
  }
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

/** The child_process.spawnSync-backed subprocess adapter. */
export const nodeSubprocess: SubprocessPort = {
  run: runSubprocess,
};
