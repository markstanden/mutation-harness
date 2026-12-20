// core/mutation-concurrency.mts — machine-level mutation audit concurrency.
//
// Pure parser shared by the audit CLI and host launcher contract. Unset or
// empty falls back to the portable default; an invalid value fails before any
// audit command runs.

/** Default Stryker workers and matching container resource caps. */
export const DEFAULT_MUTATION_CONCURRENCY = 4;

/** Parsed MUTATION_CONCURRENCY setting or an actionable error. */
export type MutationConcurrencyResult =
  | { readonly kind: "ok"; readonly concurrency: number }
  | { readonly kind: "error"; readonly message: string };

/**
 * Parse the MUTATION_CONCURRENCY value: unset or empty uses the portable
 * default, otherwise a positive safe integer.
 *
 * @param raw The raw environment value, if set.
 * @returns The resolved concurrency or an error message.
 */
export function parseMutationConcurrency(
  raw: string | undefined,
): MutationConcurrencyResult {
  if (raw === undefined || raw === "") {
    return { kind: "ok", concurrency: DEFAULT_MUTATION_CONCURRENCY };
  }
  if (!/^[1-9]\d*$/u.test(raw)) {
    return { kind: "error", message: invalidConcurrencyMessage(raw) };
  }
  const concurrency = Number(raw);
  if (!Number.isSafeInteger(concurrency)) {
    return { kind: "error", message: invalidConcurrencyMessage(raw) };
  }
  return { kind: "ok", concurrency };
}

function invalidConcurrencyMessage(raw: string): string {
  return `MUTATION_CONCURRENCY must be a positive integer; got: ${raw}`;
}
