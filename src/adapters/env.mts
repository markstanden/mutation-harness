// adapters/env.mts — the environment capability and its process.env adapter.

/** The environment capability the engine depends on. */
export interface EnvPort {
  /** Read one named environment variable. */
  get(name: string): string | undefined;
  /** Snapshot the process environment as a copy. */
  snapshot(): NodeJS.ProcessEnv;
}

/**
 * Read one named environment variable.
 *
 * @param name The variable name.
 * @returns The value, or undefined when absent.
 */
function envGet(name: string): string | undefined {
  return process.env[name];
}

/**
 * Snapshot the process environment as a copy.
 *
 * @returns A copy of the current environment.
 */
function envSnapshot(): NodeJS.ProcessEnv {
  return { ...process.env };
}

/** The process.env-backed environment adapter. */
export const nodeEnv: EnvPort = {
  get: envGet,
  snapshot: envSnapshot,
};
