// adapters/process.mts — the process capability and its node process adapter.

/** The process capability the CLI depends on. */
export interface ProcessPort {
  /** Read the process argument vector in order. */
  argv(): readonly string[];
  /** Read the process working directory. */
  cwd(): string;
  /** Write one stdout chunk. */
  writeStdout(chunk: string): void;
  /** Write one stderr chunk. */
  writeStderr(chunk: string): void;
  /** Set the status the process exits with. */
  setExitCode(code: number): void;
}

/**
 * Read the process argument vector.
 *
 * @returns A copy of the current process arguments.
 */
function processArgv(): readonly string[] {
  return [...process.argv];
}

/**
 * Read the process working directory.
 *
 * @returns The current working directory.
 */
function processCwd(): string {
  return process.cwd();
}

/**
 * Write one stdout chunk.
 *
 * @param chunk The chunk to write.
 */
function writeStdout(chunk: string): void {
  process.stdout.write(chunk);
}

/**
 * Write one stderr chunk.
 *
 * @param chunk The chunk to write.
 */
function writeStderr(chunk: string): void {
  process.stderr.write(chunk);
}

/**
 * Set the process exit status.
 *
 * @param code The exit status.
 */
function setExitCode(code: number): void {
  process.exitCode = code;
}

/** The node process-backed adapter. */
export const nodeProcess: ProcessPort = {
  argv: processArgv,
  cwd: processCwd,
  writeStdout,
  writeStderr,
  setExitCode,
};
