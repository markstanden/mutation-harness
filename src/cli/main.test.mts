// Tests for src/cli/main.mts: executable entry wiring and help exit status.

import assert from "node:assert/strict";
import { test } from "node:test";

import { cliUsage } from "./run.mts";

test("main entry prints usage and exits zero for --help", async () => {
  // Arrange
  const originalArgv = [...process.argv];
  const originalExitCode = process.exitCode;
  const originalWrite = process.stdout.write.bind(process.stdout);
  const chunks: string[] = [];
  process.argv = ["node", "/opt/mutation-harness/src/cli/main.mts", "--help"];
  process.stdout.write = ((chunk: string | Uint8Array) => {
    chunks.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  try {
    // Act
    await import("./main.mts");
  } finally {
    process.stdout.write = originalWrite;
    process.argv = originalArgv;
  }

  // Assert
  assert.equal(chunks.join(""), cliUsage());
  assert.equal(process.exitCode, 0);
  process.exitCode = originalExitCode;
});
