// Tests for src/core/mutation-config.mts: schema validation for consumer
// mutation configs, defaults and stable error fragments.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  parseMutationConfig,
  parseMutationConfigText,
} from "./mutation-config.mts";

const MINIMAL = { schemaVersion: 1 };
const IMAGE =
  "ghcr.io/markstanden/mutation-harness-node:v1.2.3@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const STRYKER = {
  cwd: ".",
  command:
    "tools/mutation/node_modules/.bin/stryker run tools/mutation/stryker.config.mts",
  report: ".mutation-testing/report.json",
};
const DOTNET = {
  name: "Core",
  testProjectDir: "tests/Example.Core.Tests",
  configPath: "tools/mutation/stryker-core.json",
};

test("parseMutationConfig accepts a minimal schemaVersion 1 config", () => {
  // Act & Assert
  assert.deepEqual(parseMutationConfig(MINIMAL), {
    kind: "ok",
    config: { schemaVersion: 1 },
  });
});

test("parseMutationConfig accepts a complete mixed config", () => {
  // Arrange
  const input = {
    schemaVersion: 1,
    image: IMAGE,
    coverage: { command: "npm run test:coverage" },
    stryker: {
      ...STRYKER,
      forceArgs: ["--force", "--clean"],
      dryArgs: ["--dryRunOnly"],
    },
    dotnet: [DOTNET],
  };

  // Act & Assert
  assert.deepEqual(parseMutationConfig(input), {
    kind: "ok",
    config: {
      schemaVersion: 1,
      image: IMAGE,
      coverage: { command: "npm run test:coverage" },
      stryker: {
        ...STRYKER,
        forceArgs: ["--force", "--clean"],
        dryArgs: ["--dryRunOnly"],
      },
      dotnet: [DOTNET],
    },
  });
});

test("parseMutationConfig accepts a digest-only image pin", () => {
  // Arrange
  const digestOnly =
    "ghcr.io/markstanden/mutation-harness-node@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  // Act
  const result = parseMutationConfig({
    schemaVersion: 1,
    image: digestOnly,
  });

  // Assert
  assert.deepEqual(result, {
    kind: "ok",
    config: { schemaVersion: 1, image: digestOnly },
  });
});

test("parseMutationConfig applies default Stryker arguments when omitted", () => {
  // Act
  const result = parseMutationConfig({ schemaVersion: 1, stryker: STRYKER });

  // Assert
  assert.equal(result.kind, "ok");
  const args =
    result.kind === "ok" && result.config.stryker !== undefined
      ? {
          forceArgs: result.config.stryker.forceArgs,
          dryArgs: result.config.stryker.dryArgs,
        }
      : null;
  assert.deepEqual(args, {
    forceArgs: ["--force"],
    dryArgs: ["--dryRunOnly"],
  });
});

test("parseMutationConfig accepts empty Stryker argument arrays", () => {
  // Arrange
  const input = {
    schemaVersion: 1,
    stryker: { ...STRYKER, forceArgs: [], dryArgs: [] },
  };

  // Act
  const result = parseMutationConfig(input);

  // Assert
  assert.equal(result.kind, "ok");
  assert.deepEqual(
    result.kind === "ok" ? result.config.stryker?.forceArgs : null,
    [],
  );
  assert.deepEqual(
    result.kind === "ok" ? result.config.stryker?.dryArgs : null,
    [],
  );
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
    fragment: "mutation config requires schemaVersion: 1",
  },
  {
    scenario: "schemaVersion 2",
    input: { schemaVersion: 2 },
    fragment: "unsupported mutation config schemaVersion: 2 (expected 1)",
  },
  {
    scenario: "a non-string image pin",
    input: { schemaVersion: 1, image: 7 },
    fragment: "image must be a non-empty string",
  },
  {
    scenario: "a blank image pin",
    input: { schemaVersion: 1, image: "   " },
    fragment: "image must be a non-empty string",
  },
  {
    scenario: "a mutable image tag without a digest",
    input: {
      schemaVersion: 1,
      image: "ghcr.io/markstanden/mutation-harness-node:v1.2.3",
    },
    fragment:
      "image must be a digest-pinned reference ending in @sha256:<64 hex>",
  },
  {
    scenario: "the latest image tag without a digest",
    input: {
      schemaVersion: 1,
      image: "ghcr.io/markstanden/mutation-harness-node:latest",
    },
    fragment:
      "image must be a digest-pinned reference ending in @sha256:<64 hex>",
  },
  {
    scenario: "a malformed image digest",
    input: {
      schemaVersion: 1,
      image: "ghcr.io/markstanden/mutation-harness-node@sha256:abc",
    },
    fragment:
      "image must be a digest-pinned reference ending in @sha256:<64 hex>",
  },
  {
    scenario: "a mutable latest tag even with a digest",
    input: {
      schemaVersion: 1,
      image:
        "ghcr.io/markstanden/mutation-harness-node:latest@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    },
    fragment: "image must not use the mutable latest tag",
  },
  {
    scenario: "a null image pin",
    input: { schemaVersion: 1, image: null },
    fragment: "image must be a non-empty string",
  },
  {
    scenario: "a 63-hex digest",
    input: {
      schemaVersion: 1,
      image: `ghcr.io/markstanden/mutation-harness-node@sha256:${"a".repeat(63)}`,
    },
    fragment:
      "image must be a digest-pinned reference ending in @sha256:<64 hex>",
  },
  {
    scenario: "a 65-hex digest",
    input: {
      schemaVersion: 1,
      image: `ghcr.io/markstanden/mutation-harness-node@sha256:${"a".repeat(65)}`,
    },
    fragment:
      "image must be a digest-pinned reference ending in @sha256:<64 hex>",
  },
  {
    scenario: "an uppercase digest",
    input: {
      schemaVersion: 1,
      image: `ghcr.io/markstanden/mutation-harness-node@sha256:${"A".repeat(64)}`,
    },
    fragment:
      "image must be a digest-pinned reference ending in @sha256:<64 hex>",
  },
  {
    scenario: "an empty image reference",
    input: {
      schemaVersion: 1,
      image: `@sha256:${"a".repeat(64)}`,
    },
    fragment:
      "image must be a digest-pinned reference ending in @sha256:<64 hex>",
  },
  {
    scenario: "an image reference containing whitespace",
    input: {
      schemaVersion: 1,
      image: `ghcr.io/markstanden/mutation-harness node@sha256:${"a".repeat(64)}`,
    },
    fragment:
      "image must be a digest-pinned reference ending in @sha256:<64 hex>",
  },
  {
    scenario: "non-object coverage",
    input: { schemaVersion: 1, coverage: "npm test" },
    fragment: "coverage must be an object",
  },
  {
    scenario: "missing coverage command",
    input: { schemaVersion: 1, coverage: {} },
    fragment: "coverage.command must be a non-empty string",
  },
  {
    scenario: "blank coverage command",
    input: { schemaVersion: 1, coverage: { command: "   " } },
    fragment: "coverage.command must be a non-empty string",
  },
  {
    scenario: "non-object stryker",
    input: { schemaVersion: 1, stryker: [] },
    fragment: "stryker must be an object",
  },
  {
    scenario: "missing stryker cwd",
    input: { schemaVersion: 1, stryker: { ...STRYKER, cwd: "" } },
    fragment: "stryker.cwd must be a non-empty string",
  },
  {
    scenario: "missing stryker command",
    input: { schemaVersion: 1, stryker: { ...STRYKER, command: 7 } },
    fragment: "stryker.command must be a non-empty string",
  },
  {
    scenario: "blank stryker report",
    input: { schemaVersion: 1, stryker: { ...STRYKER, report: " " } },
    fragment: "stryker.report must be a non-empty string",
  },
  {
    scenario: "non-array forceArgs",
    input: { schemaVersion: 1, stryker: { ...STRYKER, forceArgs: "--force" } },
    fragment: "stryker.forceArgs must be an array of strings",
  },
  {
    scenario: "non-string forceArgs entry",
    input: { schemaVersion: 1, stryker: { ...STRYKER, forceArgs: [1] } },
    fragment: "stryker.forceArgs must be an array of strings",
  },
  {
    scenario: "non-array dryArgs",
    input: { schemaVersion: 1, stryker: { ...STRYKER, dryArgs: "--dry" } },
    fragment: "stryker.dryArgs must be an array of strings",
  },
  {
    scenario: "non-object dotnet section",
    input: { schemaVersion: 1, dotnet: DOTNET },
    fragment: "dotnet must be an array",
  },
  {
    scenario: "non-object dotnet target",
    input: { schemaVersion: 1, dotnet: ["Core"] },
    fragment: "dotnet[0] must be an object",
  },
  {
    scenario: "missing dotnet target name",
    input: { schemaVersion: 1, dotnet: [{ ...DOTNET, name: "" }] },
    fragment: "dotnet[0].name must be a non-empty string",
  },
  {
    scenario: "missing dotnet testProjectDir",
    input: {
      schemaVersion: 1,
      dotnet: [{ ...DOTNET, testProjectDir: "" }],
    },
    fragment: "dotnet[0].testProjectDir must be a non-empty string",
  },
  {
    scenario: "missing dotnet configPath",
    input: { schemaVersion: 1, dotnet: [{ ...DOTNET, configPath: "" }] },
    fragment: "dotnet[0].configPath must be a non-empty string",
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
  const input = { schemaVersion: 1, dotnet: [DOTNET, { ...DOTNET, name: "" }] };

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
    config: { schemaVersion: 1 },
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
