// Tests for src/core/mutation-concurrency.mts: the machine-level mutation
// concurrency setting shared by the engine and container launcher contract.

import assert from "node:assert/strict";
import { test } from "node:test";

import { parseMutationConcurrency } from "./mutation-concurrency.mts";

test("parseMutationConcurrency uses the portable default when unset", () => {
  // Act & Assert
  assert.deepEqual(parseMutationConcurrency(undefined), {
    kind: "ok",
    concurrency: 4,
  });
});

test("parseMutationConcurrency uses the portable default when empty", () => {
  // Act & Assert
  assert.deepEqual(parseMutationConcurrency(""), {
    kind: "ok",
    concurrency: 4,
  });
});

// Why not use property here: fixed parser boundaries; generated digits mostly repeat the same success path.
for (const { raw, expected, scenario } of [
  { raw: "1", expected: 1, scenario: "minimum" },
  { raw: "8", expected: 8, scenario: "typical" },
  { raw: "16", expected: 16, scenario: "large host profile" },
  {
    raw: String(Number.MAX_SAFE_INTEGER),
    expected: Number.MAX_SAFE_INTEGER,
    scenario: "maximum safe integer",
  },
]) {
  test(`parseMutationConcurrency returns ${expected} for ${scenario}`, () => {
    // Act
    const result = parseMutationConcurrency(raw);

    // Assert
    assert.deepEqual(result, { kind: "ok", concurrency: expected });
  });
}

// Why not use property here: fixed parser boundaries pin the regex and safe-integer branches; generated digits would mostly exercise the same success path.
const INVALID_CONCURRENCY_CASES = [
  { raw: "0", scenario: "zero" },
  { raw: "-1", scenario: "negative" },
  { raw: "4.5", scenario: "fractional" },
  { raw: "8x", scenario: "trailing text" },
  { raw: " ", scenario: "space only" },
  { raw: "\t", scenario: "tab only" },
  { raw: " 8", scenario: "leading space" },
  { raw: "8 ", scenario: "trailing space" },
  { raw: "08", scenario: "leading zero" },
  {
    raw: String(Number.MAX_SAFE_INTEGER + 1),
    scenario: "overflowing safe integer",
  },
];

for (const { raw, scenario } of INVALID_CONCURRENCY_CASES) {
  test(`parseMutationConcurrency rejects ${scenario}`, () => {
    // Act
    const result = parseMutationConcurrency(raw);

    // Assert
    assert.equal(result.kind, "error");
    const message = result.kind === "error" ? result.message : "";
    assert.match(
      message,
      /^MUTATION_CONCURRENCY must be a positive integer; got: /u,
    );
    assert.equal(message.endsWith(`got: ${raw}`), true);
  });
}
