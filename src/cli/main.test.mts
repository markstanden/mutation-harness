// Tests for src/cli/main.mts: executable entry wiring and help exit status.

import assert from "node:assert/strict";
import { test } from "node:test";

import { cliUsage } from "./run.mts";

// Why use ambient-environment here: the test sets a controlled argv vector and restores it in finally.
test("main entry prints usage after --help and sets exit code zero", async () => {
  // Arrange
  const originalArgv = [...process.argv];
  const originalExitCode = process.exitCode;
  const originalWrite = process.stdout.write.bind(process.stdout);
  const chunks: string[] = [];
  let exitCode: number | string | null | undefined;
  process.argv = ["node", "/opt/mutation-harness/src/cli/main.mts", "--help"];
  process.stdout.write = ((chunk: string | Uint8Array) => {
    chunks.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  try {
    // Act
    await import("./main.mts");
  } finally {
    exitCode = process.exitCode;
    process.stdout.write = originalWrite;
    process.argv = originalArgv;
    process.exitCode = originalExitCode;
  }

  // Assert
  assert.equal(chunks.join(""), cliUsage());
  assert.equal(exitCode, 0);
});
