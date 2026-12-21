// Tests for src/core/mutation-config.mts: schema v2 validation for consumer
// mutation configs, defaults kept optional and stable error fragments.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  parseMutationConfig,
  parseMutationConfigText,
} from "./mutation-config.mts";

const MINIMAL = { schemaVersion: 2 };
const IMAGE =
  "ghcr.io/markstanden/mutation-harness-node:v1.2.3@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const TAP = {
  cwd: ".",
  runner: "tap",
  testGlobs: ["tests/**/*.test.ts"],
  mutate: ["src/**/*.ts"],
};
const VITEST = {
  cwd: "frontend",
  runner: "vitest",
  vitestConfigFile: "frontend/vitest.config.ts",
  mutate: ["src/**/*.ts"],
};
const DOTNET = {
  name: "Core",
  testProjectDir: "tests/Example.Core.Tests",
  strykerConfig: {
    "stryker-config": {
      project: "Example.Core.csproj",
      "mutation-level": "Standard",
    },
  },
};

test("parseMutationConfig accepts a minimal schemaVersion 2 config", () => {
  // Act & Assert
  assert.deepEqual(parseMutationConfig(MINIMAL), {
    kind: "ok",
    config: { schemaVersion: 2 },
  });
});

test("parseMutationConfig accepts a complete tap config", () => {
  // Arrange
  const input = {
    schemaVersion: 2,
    image: IMAGE,
    coverage: { command: "npm run test:coverage" },
    stryker: {
      ...TAP,
      excludedTests: { "tests/slow.test.ts": "spawns workers" },
      timeoutMS: 5000,
      timeoutFactor: 0.2,
      dryRunTimeoutMinutes: 10,
      thresholds: { high: 90, low: 20, break: 0 },
      incremental: true,
      ignorePatterns: ["dist/**"],
    },
    dotnet: [DOTNET],
  };

  // Act & Assert
  assert.deepEqual(parseMutationConfig(input), { kind: "ok", config: input });
});

test("parseMutationConfig accepts a vitest config and a digest-only image pin", () => {
  // Arrange
  const digestOnly =
    "ghcr.io/markstanden/mutation-harness-node@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  // Act
  const result = parseMutationConfig({
    schemaVersion: 2,
    image: digestOnly,
    stryker: VITEST,
  });

  // Assert
  assert.deepEqual(result, {
    kind: "ok",
    config: { schemaVersion: 2, image: digestOnly, stryker: VITEST },
  });
});

test("parseMutationConfig accepts partial thresholds including an explicit null break", () => {
  // Arrange
  const stryker = { ...TAP, thresholds: { break: null } };
  const input = { schemaVersion: 2, stryker };

  // Act
  const result = parseMutationConfig(input);

  // Assert
  assert.deepEqual(result, { kind: "ok", config: input });
});

test("parseMutationConfig accepts thresholds that omit break", () => {
  // Arrange
  const input = {
    schemaVersion: 2,
    stryker: { ...TAP, thresholds: { high: 95, low: 10 } },
  };

  // Act
  const result = parseMutationConfig(input);

  // Assert
  assert.deepEqual(result, { kind: "ok", config: input });
});

// Why not use property here: fixed schema boundary cases, not a numeric or string range law.
const INVALID_CONFIG_CASES = [
  {
    scenario: "a non-object root",
    input: [],
    fragment: "mutation config must be an object",
  },
  {
    scenario: "a null root",
    input: null,
    fragment: "mutation config must be an object",
  },
  {
    scenario: "a missing schemaVersion",
    input: {},
    fragment: "mutation config requires schemaVersion: 2",
  },
  {
    scenario: "schemaVersion 1",
    input: { schemaVersion: 1 },
    fragment: "unsupported mutation config schemaVersion: 1 (expected 2)",
  },
  {
    scenario: "a non-string image pin",
    input: { schemaVersion: 2, image: 7 },
    fragment: "image must be a non-empty string",
  },
  {
    scenario: "a blank image pin",
    input: { schemaVersion: 2, image: "   " },
    fragment: "image must be a non-empty string",
  },
  {
    scenario: "a mutable image tag without a digest",
    input: {
      schemaVersion: 2,
      image: "ghcr.io/markstanden/mutation-harness-node:v1.2.3",
    },
    fragment:
      "image must be a digest-pinned reference ending in @sha256:<64 hex>",
  },
  {
    scenario: "a 63-hex digest",
    input: {
      schemaVersion: 2,
      image: `ghcr.io/markstanden/mutation-harness-node@sha256:${"a".repeat(63)}`,
    },
    fragment:
      "image must be a digest-pinned reference ending in @sha256:<64 hex>",
  },
  {
    scenario: "a mutable latest tag even with a digest",
    input: {
      schemaVersion: 2,
      image:
        "ghcr.io/markstanden/mutation-harness-node:latest@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    },
    fragment: "image must not use the mutable latest tag",
  },
  {
    scenario: "non-object coverage",
    input: { schemaVersion: 2, coverage: "npm test" },
    fragment: "coverage must be an object",
  },
  {
    scenario: "missing coverage command",
    input: { schemaVersion: 2, coverage: {} },
    fragment: "coverage.command must be a non-empty string",
  },
  {
    scenario: "non-object stryker",
    input: { schemaVersion: 2, stryker: [] },
    fragment: "stryker must be an object",
  },
  {
    scenario: "missing stryker cwd",
    input: { schemaVersion: 2, stryker: { ...TAP, cwd: "" } },
    fragment: "stryker.cwd must be a non-empty string",
  },
  {
    scenario: "an unknown stryker runner",
    input: { schemaVersion: 2, stryker: { ...TAP, runner: "jest" } },
    fragment: 'stryker.runner must be "tap" or "vitest"',
  },
  {
    scenario: "a tap config with vitestConfigFile",
    input: { schemaVersion: 2, stryker: { ...TAP, vitestConfigFile: "x" } },
    fragment: "stryker.vitestConfigFile is not valid for the tap runner",
  },
  {
    scenario: "a tap config without testGlobs",
    input: {
      schemaVersion: 2,
      stryker: { cwd: ".", runner: "tap", mutate: ["src/**"] },
    },
    fragment:
      "stryker.testGlobs must be a non-empty array of non-empty strings",
  },
  {
    scenario: "a tap config with blank testGlobs entry",
    input: {
      schemaVersion: 2,
      stryker: { ...TAP, testGlobs: [" "] },
    },
    fragment:
      "stryker.testGlobs must be a non-empty array of non-empty strings",
  },
  {
    scenario: "a vitest config with testGlobs",
    input: {
      schemaVersion: 2,
      stryker: { ...VITEST, testGlobs: ["*.test.ts"] },
    },
    fragment: "stryker.testGlobs is not valid for the vitest runner",
  },
  {
    scenario: "a vitest config without vitestConfigFile",
    input: {
      schemaVersion: 2,
      stryker: { cwd: ".", runner: "vitest", mutate: ["src/**"] },
    },
    fragment: "stryker.vitestConfigFile must be a non-empty string",
  },
  {
    scenario: "a vitest config with excludedTests",
    input: {
      schemaVersion: 2,
      stryker: { ...VITEST, excludedTests: { "a.test.ts": "reason" } },
    },
    fragment: "stryker.excludedTests is not valid for the vitest runner",
  },
  {
    scenario: "non-array mutate",
    input: { schemaVersion: 2, stryker: { ...TAP, mutate: "src/**" } },
    fragment: "stryker.mutate must be a non-empty array of non-empty strings",
  },
  {
    scenario: "empty mutate",
    input: { schemaVersion: 2, stryker: { ...TAP, mutate: [] } },
    fragment: "stryker.mutate must be a non-empty array of non-empty strings",
  },
  {
    scenario: "blank mutate entry",
    input: { schemaVersion: 2, stryker: { ...TAP, mutate: ["src/**", " "] } },
    fragment: "stryker.mutate must be a non-empty array of non-empty strings",
  },
  {
    scenario: "non-object excludedTests",
    input: { schemaVersion: 2, stryker: { ...TAP, excludedTests: [] } },
    fragment: "stryker.excludedTests must map test paths to non-empty reasons",
  },
  {
    scenario: "blank excludedTests reason",
    input: {
      schemaVersion: 2,
      stryker: { ...TAP, excludedTests: { "a.test.ts": " " } },
    },
    fragment: "stryker.excludedTests must map test paths to non-empty reasons",
  },
  {
    scenario: "a non-positive timeoutMS",
    input: { schemaVersion: 2, stryker: { ...TAP, timeoutMS: 0 } },
    fragment: "stryker.timeoutMS must be a positive integer",
  },
  {
    scenario: "a fractional timeoutFactor",
    input: { schemaVersion: 2, stryker: { ...TAP, timeoutFactor: -1 } },
    fragment: "stryker.timeoutFactor must be a non-negative finite number",
  },
  {
    scenario: "a zero dryRunTimeoutMinutes",
    input: { schemaVersion: 2, stryker: { ...TAP, dryRunTimeoutMinutes: 0 } },
    fragment: "stryker.dryRunTimeoutMinutes must be a positive number",
  },
  {
    scenario: "non-object thresholds",
    input: { schemaVersion: 2, stryker: { ...TAP, thresholds: 100 } },
    fragment: "stryker.thresholds must be an object",
  },
  {
    scenario: "a non-numeric thresholds.high",
    input: {
      schemaVersion: 2,
      stryker: { ...TAP, thresholds: { high: "100" } },
    },
    fragment: "stryker.thresholds.high must be a number",
  },
  {
    scenario: "a non-numeric thresholds.low",
    input: {
      schemaVersion: 2,
      stryker: { ...TAP, thresholds: { low: "0" } },
    },
    fragment: "stryker.thresholds.low must be a number",
  },
  {
    scenario: "an invalid thresholds.break",
    input: {
      schemaVersion: 2,
      stryker: { ...TAP, thresholds: { break: "0" } },
    },
    fragment: "stryker.thresholds.break must be a number or null",
  },
  {
    scenario: "a non-boolean incremental",
    input: { schemaVersion: 2, stryker: { ...TAP, incremental: "yes" } },
    fragment: "stryker.incremental must be a boolean",
  },
  {
    scenario: "non-array ignorePatterns",
    input: { schemaVersion: 2, stryker: { ...TAP, ignorePatterns: "dist/**" } },
    fragment: "stryker.ignorePatterns must be an array of non-empty strings",
  },
  {
    scenario: "blank ignorePatterns entry",
    input: { schemaVersion: 2, stryker: { ...TAP, ignorePatterns: [" "] } },
    fragment: "stryker.ignorePatterns must be an array of non-empty strings",
  },
  {
    scenario: "non-array dotnet section",
    input: { schemaVersion: 2, dotnet: DOTNET },
    fragment: "dotnet must be an array",
  },
  {
    scenario: "non-object dotnet target",
    input: { schemaVersion: 2, dotnet: ["Core"] },
    fragment: "dotnet[0] must be an object",
  },
  {
    scenario: "missing dotnet target name",
    input: { schemaVersion: 2, dotnet: [{ ...DOTNET, name: "" }] },
    fragment: "dotnet[0].name must be a non-empty string",
  },
  {
    scenario: "missing dotnet testProjectDir",
    input: { schemaVersion: 2, dotnet: [{ ...DOTNET, testProjectDir: "" }] },
    fragment: "dotnet[0].testProjectDir must be a non-empty string",
  },
  {
    scenario: "non-object dotnet strykerConfig",
    input: { schemaVersion: 2, dotnet: [{ ...DOTNET, strykerConfig: [] }] },
    fragment: "dotnet[0].strykerConfig must be an object",
  },
];

for (const { scenario, input, fragment } of INVALID_CONFIG_CASES) {
  test(`parseMutationConfig rejects ${scenario}`, () => {
    // Act
    const result = parseMutationConfig(input);

    // Assert
    assert.equal(result.kind, "error");
    assert.equal(result.kind === "error" ? result.message : "", fragment);
  });
}

test("parseMutationConfig rejects a missing dotnet field on a later target", () => {
  // Arrange
  const input = { schemaVersion: 2, dotnet: [DOTNET, { ...DOTNET, name: "" }] };

  // Act
  const result = parseMutationConfig(input);

  // Assert
  assert.deepEqual(result, {
    kind: "error",
    message: "dotnet[1].name must be a non-empty string",
  });
});

test("parseMutationConfigText parses valid JSON config", () => {
  // Act & Assert
  assert.deepEqual(parseMutationConfigText(JSON.stringify(MINIMAL)), {
    kind: "ok",
    config: { schemaVersion: 2 },
  });
});

test("parseMutationConfigText reports a stable prefix for malformed JSON", () => {
  // Act
  const result = parseMutationConfigText("{not json");

  // Assert
  assert.equal(result.kind, "error");
  assert.match(
    result.kind === "error" ? result.message : "",
    /^invalid mutation config JSON: /u,
  );
});
