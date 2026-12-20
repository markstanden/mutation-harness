// Tests for src/adapters/env.mts: the environment port and its process.env adapter.

import assert from "node:assert/strict";
import { test } from "node:test";

import { nodeEnv } from "./env.mts";

const NAME = "MUTATION_HARNESS_ADAPTER_ENV_TEST";

function restoreEnv(previous: string | undefined): void {
  if (previous === undefined) {
    delete process.env[NAME];
  } else {
    process.env[NAME] = previous;
  }
}

// Why use ambient-environment here: the Environment adapter reads the live process environment; the test sets and restores a unique variable.
test("nodeEnv get returns the named environment value", () => {
  // Arrange
  const previous = process.env[NAME];
  process.env[NAME] = "abc";
  try {
    // Act
    const value = nodeEnv.get(NAME);

    // Assert
    assert.equal(value, "abc");
  } finally {
    restoreEnv(previous);
  }
});

// Why use ambient-environment here: the Environment adapter reads the live process environment; the test removes a unique variable and restores it.
test("nodeEnv get returns undefined for an absent name", () => {
  // Arrange
  const previous = process.env[NAME];
  delete process.env[NAME];
  try {
    // Act
    const value = nodeEnv.get(NAME);

    // Assert
    assert.equal(value, undefined);
  } finally {
    restoreEnv(previous);
  }
});

// Why use ambient-environment here: the snapshot copies the live process environment; the test sets and restores a unique variable.
test("nodeEnv snapshot contains current environment entries", () => {
  // Arrange
  const previous = process.env[NAME];
  process.env[NAME] = "abc";
  try {
    // Act
    const snapshot = nodeEnv.snapshot();

    // Assert
    assert.equal(snapshot[NAME], "abc");
  } finally {
    restoreEnv(previous);
  }
});

// Why use ambient-environment here: the snapshot copies the live process environment; the test sets and restores a unique variable.
test("nodeEnv snapshot returns an independent copy", () => {
  // Arrange
  const previous = process.env[NAME];
  process.env[NAME] = "abc";
  try {
    // Act
    const snapshot = nodeEnv.snapshot();

    // Assert
    snapshot[NAME] = "changed";
    assert.equal(process.env[NAME], "abc");
  } finally {
    restoreEnv(previous);
  }
});
