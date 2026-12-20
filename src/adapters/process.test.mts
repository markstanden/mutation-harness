// Tests for src/adapters/process.mts: the process port and its node adapter.

import assert from "node:assert/strict";
import { test } from "node:test";

import { nodeProcess } from "./process.mts";

// Why use ambient-environment here: the Process adapter exposes the live argument vector; the test pins the same platform query.
test("nodeProcess argv returns the process argument vector", () => {
  // Act
  const args = nodeProcess.argv();

  // Assert
  assert.deepEqual(args, [...process.argv]);
});

// Why use ambient-environment here: the Process adapter exposes the process working directory; the test pins the same platform query.
test("nodeProcess cwd returns the process working directory", () => {
  // Act
  const directory = nodeProcess.cwd();

  // Assert
  assert.equal(directory, process.cwd());
});

test("nodeProcess writeStdout writes the chunk", () => {
  // Arrange
  const original = process.stdout.write.bind(process.stdout);
  const chunks: string[] = [];
  process.stdout.write = ((chunk: string | Uint8Array) => {
    chunks.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  try {
    // Act
    nodeProcess.writeStdout("out\n");

    // Assert
    assert.deepEqual(chunks, ["out\n"]);
  } finally {
    process.stdout.write = original;
  }
});

test("nodeProcess writeStderr writes the chunk", () => {
  // Arrange
  const original = process.stderr.write.bind(process.stderr);
  const chunks: string[] = [];
  process.stderr.write = ((chunk: string | Uint8Array) => {
    chunks.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    // Act
    nodeProcess.writeStderr("err\n");

    // Assert
    assert.deepEqual(chunks, ["err\n"]);
  } finally {
    process.stderr.write = original;
  }
});

test("nodeProcess setExitCode records the exit status", () => {
  // Arrange
  const previous = process.exitCode;
  try {
    // Act
    nodeProcess.setExitCode(2);

    // Assert
    assert.equal(process.exitCode, 2);
  } finally {
    process.exitCode = previous;
  }
});
