// Tests for src/core/mutation-config.mts: schema v3 validation, named setups,
// explicit default inheritance and setup selection over parsed configs.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  parseMutationConfig,
  parseMutationConfigText,
  selectMutationSetup,
} from "./mutation-config.mts";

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
  strykerConfig: { "stryker-config": { project: "Example.Core.csproj" } },
};

function withSetup(
  setup: Record<string, unknown>,
  top: Record<string, unknown> = {},
): Record<string, unknown> {
  return { schemaVersion: 3, ...top, setups: { default: setup } };
}

test("parseMutationConfig accepts a minimal schemaVersion 3 default setup", () => {
  // Act & Assert
  assert.deepEqual(
    parseMutationConfig({ schemaVersion: 3, setups: { default: {} } }),
    { kind: "ok", config: { schemaVersion: 3, setups: { default: {} } } },
  );
});

test("parseMutationConfig accepts a complete default setup and shared sections", () => {
  // Arrange
  const setup = {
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
  const input = {
    schemaVersion: 3,
    image: IMAGE,
    coverage: { command: "npm run test:coverage" },
    setups: { default: setup },
  };

  // Act & Assert
  assert.deepEqual(parseMutationConfig(input), {
    kind: "ok",
    config: input,
  });
});

test("parseMutationConfig accepts a digest-only image and a vitest default setup", () => {
  // Arrange
  const digestOnly =
    "ghcr.io/markstanden/mutation-harness-node@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  // Act
  const result = parseMutationConfig(
    withSetup({ stryker: VITEST }, { image: digestOnly }),
  );

  // Assert
  assert.deepEqual(result, {
    kind: "ok",
    config: {
      schemaVersion: 3,
      image: digestOnly,
      setups: { default: { stryker: VITEST } },
    },
  });
});

test("parseMutationConfig accepts partial thresholds including an explicit null break", () => {
  // Arrange
  const setup = { stryker: { ...TAP, thresholds: { break: null } } };

  // Act
  const result = parseMutationConfig(withSetup(setup));

  // Assert
  assert.deepEqual(result, {
    kind: "ok",
    config: { schemaVersion: 3, setups: { default: setup } },
  });
});

test("parseMutationConfig accepts thresholds that omit break", () => {
  // Arrange
  const setup = {
    stryker: { ...TAP, thresholds: { high: 95, low: 10 } },
  };

  // Act
  const result = parseMutationConfig(withSetup(setup));

  // Assert
  assert.deepEqual(result, {
    kind: "ok",
    config: { schemaVersion: 3, setups: { default: setup } },
  });
});

test("parseMutationConfig resolves a named setup overridden over default", () => {
  // Arrange
  const input = {
    schemaVersion: 3,
    setups: {
      default: {
        stryker: { ...TAP, excludedTests: { "tests/a.test.ts": "slow" } },
        dotnet: [DOTNET],
      },
      trial: {
        extends: "default",
        stryker: { timeoutFactor: 0, mutate: ["src/specific.ts"] },
      },
    },
  };
  const expectedStryker = {
    ...TAP,
    excludedTests: { "tests/a.test.ts": "slow" },
    mutate: ["src/specific.ts"],
    timeoutFactor: 0,
  };

  // Act
  const result = parseMutationConfig(input);

  // Assert
  assert.deepEqual(result, {
    kind: "ok",
    config: {
      schemaVersion: 3,
      setups: {
        default: {
          stryker: {
            ...TAP,
            excludedTests: { "tests/a.test.ts": "slow" },
          },
          dotnet: [DOTNET],
        },
        trial: {
          extends: "default",
          stryker: expectedStryker,
          dotnet: [DOTNET],
        },
      },
    },
  });
});

test("parseMutationConfig lets a named setup without extends omit inherited sections", () => {
  // Arrange
  const input = {
    schemaVersion: 3,
    setups: {
      default: { stryker: TAP },
      standalone: {},
    },
  };

  // Act
  const result = parseMutationConfig(input);

  // Assert
  assert.deepEqual(result, {
    kind: "ok",
    config: {
      schemaVersion: 3,
      setups: { default: { stryker: TAP }, standalone: {} },
    },
  });
});

test("parseMutationConfig lets an extending setup override dotnet explicitly", () => {
  // Arrange
  const other = {
    name: "Other",
    testProjectDir: "tests/Other.Tests",
    strykerConfig: { "stryker-config": { project: "Other.csproj" } },
  };
  const input = {
    schemaVersion: 3,
    setups: {
      default: { stryker: TAP, dotnet: [DOTNET] },
      trial: { extends: "default", dotnet: [other] },
    },
  };

  // Act
  const result = parseMutationConfig(input);

  // Assert
  assert.deepEqual(result, {
    kind: "ok",
    config: {
      schemaVersion: 3,
      setups: {
        default: { stryker: TAP, dotnet: [DOTNET] },
        trial: {
          extends: "default",
          stryker: TAP,
          dotnet: [other],
        },
      },
    },
  });
});

test("parseMutationConfig with an extending setup and no sections produces no inherited sections", () => {
  // Arrange
  const input = {
    schemaVersion: 3,
    setups: {
      default: {},
      trial: { extends: "default" },
    },
  };

  // Act
  const result = parseMutationConfig(input);

  // Assert
  assert.deepEqual(result, {
    kind: "ok",
    config: {
      schemaVersion: 3,
      setups: { default: {}, trial: { extends: "default" } },
    },
  });
});

// Why not use property here: fixed schema boundary cases, not a generated range law.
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
    input: { setups: { default: {} } },
    fragment: "mutation config requires schemaVersion: 3",
  },
  {
    scenario: "schemaVersion 2",
    input: { schemaVersion: 2 },
    fragment: "unsupported mutation config schemaVersion: 2 (expected 3)",
  },
  {
    scenario: "a non-string image pin",
    input: { schemaVersion: 3, image: 7, setups: { default: {} } },
    fragment: "image must be a non-empty string",
  },
  {
    scenario: "a blank image pin",
    input: { schemaVersion: 3, image: "   ", setups: { default: {} } },
    fragment: "image must be a non-empty string",
  },
  {
    scenario: "a mutable image tag without a digest",
    input: {
      schemaVersion: 3,
      image: "ghcr.io/markstanden/mutation-harness-node:v1.2.3",
      setups: { default: {} },
    },
    fragment:
      "image must be a digest-pinned reference ending in @sha256:<64 hex>",
  },
  {
    scenario: "a 63-hex digest",
    input: {
      schemaVersion: 3,
      image: `ghcr.io/markstanden/mutation-harness-node@sha256:${"a".repeat(63)}`,
      setups: { default: {} },
    },
    fragment:
      "image must be a digest-pinned reference ending in @sha256:<64 hex>",
  },
  {
    scenario: "a mutable latest tag even with a digest",
    input: {
      schemaVersion: 3,
      image:
        "ghcr.io/markstanden/mutation-harness-node:latest@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      setups: { default: {} },
    },
    fragment: "image must not use the mutable latest tag",
  },
  {
    scenario: "non-object coverage",
    input: { schemaVersion: 3, coverage: "npm test", setups: { default: {} } },
    fragment: "coverage must be an object",
  },
  {
    scenario: "missing coverage command",
    input: { schemaVersion: 3, coverage: {}, setups: { default: {} } },
    fragment: "coverage.command must be a non-empty string",
  },
  {
    scenario: "non-object setups",
    input: { schemaVersion: 3, setups: [] },
    fragment: "setups must be an object",
  },
  {
    scenario: "missing default setup",
    input: { schemaVersion: 3, setups: { trial: {} } },
    fragment: "setups must include default",
  },
  {
    scenario: "an invalid setup name",
    input: { schemaVersion: 3, setups: { default: {}, bad_name: {} } },
    fragment: "invalid setup name: bad_name",
  },
  {
    scenario: "a non-object setup",
    input: { schemaVersion: 3, setups: { default: [] } },
    fragment: "setups.default must be an object",
  },
  {
    scenario: "a default setup declaring extends",
    input: {
      schemaVersion: 3,
      setups: { default: { extends: "default" } },
    },
    fragment: "setups.default must not declare extends",
  },
  {
    scenario: "a named setup extending a non-default setup",
    input: {
      schemaVersion: 3,
      setups: { default: {}, trial: { extends: "other" } },
    },
    fragment: 'setups.trial.extends must be "default"',
  },
  {
    scenario: "a non-object setup stryker section",
    input: withSetup({ stryker: [] }),
    fragment: "setups.default.stryker must be an object",
  },
  {
    scenario: "a non-object named setup stryker section",
    input: {
      schemaVersion: 3,
      setups: {
        default: { stryker: TAP },
        trial: { extends: "default", stryker: "fast" },
      },
    },
    fragment: "setups.trial.stryker must be an object",
  },
  {
    scenario: "missing stryker cwd",
    input: withSetup({ stryker: { ...TAP, cwd: "" } }),
    fragment: "setups.default: stryker.cwd must be a non-empty string",
  },
  {
    scenario: "an unknown stryker runner",
    input: withSetup({ stryker: { ...TAP, runner: "jest" } }),
    fragment: 'setups.default: stryker.runner must be "tap" or "vitest"',
  },
  {
    scenario: "a tap config with vitestConfigFile",
    input: withSetup({ stryker: { ...TAP, vitestConfigFile: "x" } }),
    fragment:
      "setups.default: stryker.vitestConfigFile is not valid for the tap runner",
  },
  {
    scenario: "a tap config without testGlobs",
    input: withSetup({
      stryker: { cwd: ".", runner: "tap", mutate: ["src/**"] },
    }),
    fragment:
      "setups.default: stryker.testGlobs must be a non-empty array of non-empty strings",
  },
  {
    scenario: "empty testGlobs",
    input: withSetup({ stryker: { ...TAP, testGlobs: [] } }),
    fragment:
      "setups.default: stryker.testGlobs must be a non-empty array of non-empty strings",
  },
  {
    scenario: "a tap config with blank testGlobs entry",
    input: withSetup({ stryker: { ...TAP, testGlobs: [" "] } }),
    fragment:
      "setups.default: stryker.testGlobs must be a non-empty array of non-empty strings",
  },
  {
    scenario: "a vitest config with testGlobs",
    input: withSetup({ stryker: { ...VITEST, testGlobs: ["*.test.ts"] } }),
    fragment:
      "setups.default: stryker.testGlobs is not valid for the vitest runner",
  },
  {
    scenario: "a vitest config without vitestConfigFile",
    input: withSetup({
      stryker: { cwd: ".", runner: "vitest", mutate: ["src/**"] },
    }),
    fragment:
      "setups.default: stryker.vitestConfigFile must be a non-empty string",
  },
  {
    scenario: "a vitest config with excludedTests",
    input: withSetup({
      stryker: { ...VITEST, excludedTests: { "a.test.ts": "reason" } },
    }),
    fragment:
      "setups.default: stryker.excludedTests is not valid for the vitest runner",
  },
  {
    scenario: "non-array mutate",
    input: withSetup({ stryker: { ...TAP, mutate: "src/**" } }),
    fragment:
      "setups.default: stryker.mutate must be a non-empty array of non-empty strings",
  },
  {
    scenario: "empty mutate",
    input: withSetup({ stryker: { ...TAP, mutate: [] } }),
    fragment:
      "setups.default: stryker.mutate must be a non-empty array of non-empty strings",
  },
  {
    scenario: "blank mutate entry",
    input: withSetup({ stryker: { ...TAP, mutate: ["src/**", " "] } }),
    fragment:
      "setups.default: stryker.mutate must be a non-empty array of non-empty strings",
  },
  {
    scenario: "non-object excludedTests",
    input: withSetup({ stryker: { ...TAP, excludedTests: [] } }),
    fragment:
      "setups.default: stryker.excludedTests must map test paths to non-empty reasons",
  },
  {
    scenario: "blank excludedTests reason",
    input: withSetup({
      stryker: { ...TAP, excludedTests: { "a.test.ts": " " } },
    }),
    fragment:
      "setups.default: stryker.excludedTests must map test paths to non-empty reasons",
  },
  {
    scenario: "a non-positive timeoutMS",
    input: withSetup({ stryker: { ...TAP, timeoutMS: 0 } }),
    fragment: "setups.default: stryker.timeoutMS must be a positive integer",
  },
  {
    scenario: "a negative timeoutFactor",
    input: withSetup({ stryker: { ...TAP, timeoutFactor: -1 } }),
    fragment:
      "setups.default: stryker.timeoutFactor must be a non-negative finite number",
  },
  {
    scenario: "a non-number timeoutFactor",
    input: withSetup({ stryker: { ...TAP, timeoutFactor: "fast" } }),
    fragment:
      "setups.default: stryker.timeoutFactor must be a non-negative finite number",
  },
  {
    scenario: "a zero dryRunTimeoutMinutes",
    input: withSetup({ stryker: { ...TAP, dryRunTimeoutMinutes: 0 } }),
    fragment:
      "setups.default: stryker.dryRunTimeoutMinutes must be a positive number",
  },
  {
    scenario: "non-object thresholds",
    input: withSetup({ stryker: { ...TAP, thresholds: 100 } }),
    fragment: "setups.default: stryker.thresholds must be an object",
  },
  {
    scenario: "a non-numeric thresholds.high",
    input: withSetup({ stryker: { ...TAP, thresholds: { high: "100" } } }),
    fragment: "setups.default: stryker.thresholds.high must be a number",
  },
  {
    scenario: "a non-numeric thresholds.low",
    input: withSetup({ stryker: { ...TAP, thresholds: { low: "0" } } }),
    fragment: "setups.default: stryker.thresholds.low must be a number",
  },
  {
    scenario: "an invalid thresholds.break",
    input: withSetup({ stryker: { ...TAP, thresholds: { break: "0" } } }),
    fragment:
      "setups.default: stryker.thresholds.break must be a number or null",
  },
  {
    scenario: "a non-boolean incremental",
    input: withSetup({ stryker: { ...TAP, incremental: "yes" } }),
    fragment: "setups.default: stryker.incremental must be a boolean",
  },
  {
    scenario: "non-array ignorePatterns",
    input: withSetup({ stryker: { ...TAP, ignorePatterns: "dist/**" } }),
    fragment:
      "setups.default: stryker.ignorePatterns must be an array of non-empty strings",
  },
  {
    scenario: "blank ignorePatterns entry",
    input: withSetup({ stryker: { ...TAP, ignorePatterns: [" "] } }),
    fragment:
      "setups.default: stryker.ignorePatterns must be an array of non-empty strings",
  },
  {
    scenario: "non-array dotnet section",
    input: withSetup({ dotnet: DOTNET }),
    fragment: "setups.default: dotnet must be an array",
  },
  {
    scenario: "non-object dotnet target",
    input: withSetup({ dotnet: ["Core"] }),
    fragment: "setups.default: dotnet[0] must be an object",
  },
  {
    scenario: "missing dotnet target name",
    input: withSetup({ dotnet: [{ ...DOTNET, name: "" }] }),
    fragment: "setups.default: dotnet[0].name must be a non-empty string",
  },
  {
    scenario: "missing dotnet testProjectDir",
    input: withSetup({ dotnet: [{ ...DOTNET, testProjectDir: "" }] }),
    fragment:
      "setups.default: dotnet[0].testProjectDir must be a non-empty string",
  },
  {
    scenario: "non-object dotnet strykerConfig",
    input: withSetup({ dotnet: [{ ...DOTNET, strykerConfig: [] }] }),
    fragment: "setups.default: dotnet[0].strykerConfig must be an object",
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
  const input = withSetup({ dotnet: [DOTNET, { ...DOTNET, name: "" }] });

  // Act
  const result = parseMutationConfig(input);

  // Assert
  assert.deepEqual(result, {
    kind: "error",
    message: "setups.default: dotnet[1].name must be a non-empty string",
  });
});

test("selectMutationSetup reads the default setup and shared sections", () => {
  // Arrange
  const parsed = parseMutationConfig({
    schemaVersion: 3,
    image: IMAGE,
    coverage: { command: "npm run test:coverage" },
    setups: { default: { stryker: TAP, dotnet: [DOTNET] } },
  });
  assert.equal(parsed.kind, "ok");
  if (parsed.kind !== "ok") {
    return;
  }

  // Act
  const selected = selectMutationSetup(parsed.config);

  // Assert
  assert.deepEqual(selected, {
    kind: "ok",
    config: {
      schemaVersion: 3,
      setup: "default",
      image: IMAGE,
      coverage: { command: "npm run test:coverage" },
      stryker: TAP,
      dotnet: [DOTNET],
    },
  });
});

test("selectMutationSetup selects the default setup without shared sections", () => {
  // Arrange
  const parsed = parseMutationConfig({
    schemaVersion: 3,
    setups: { default: { stryker: TAP } },
  });
  assert.equal(parsed.kind, "ok");
  if (parsed.kind !== "ok") {
    return;
  }

  // Act
  const selected = selectMutationSetup(parsed.config, "default");

  // Assert
  assert.deepEqual(selected, {
    kind: "ok",
    config: { schemaVersion: 3, setup: "default", stryker: TAP },
  });
});

test("selectMutationSetup returns the selected setup name", () => {
  // Arrange
  const parsed = parseMutationConfig({
    schemaVersion: 3,
    setups: { default: {}, trial: { extends: "default" } },
  });
  assert.equal(parsed.kind, "ok");
  if (parsed.kind !== "ok") {
    return;
  }

  // Act
  const selected = selectMutationSetup(parsed.config, "trial");

  // Assert
  assert.deepEqual(selected, {
    kind: "ok",
    config: { schemaVersion: 3, setup: "trial" },
  });
});

test("selectMutationSetup rejects an unknown setup name", () => {
  // Arrange
  const parsed = parseMutationConfig({
    schemaVersion: 3,
    setups: { default: {} },
  });
  assert.equal(parsed.kind, "ok");
  if (parsed.kind !== "ok") {
    return;
  }

  // Act
  const selected = selectMutationSetup(parsed.config, "missing");

  // Assert
  assert.deepEqual(selected, {
    kind: "error",
    message: "unknown mutation setup: missing",
  });
});

// Why not use property here: fixed inherited Object property names pin setup lookup collisions, not a generated domain.
for (const name of ["constructor", "__proto__", "toString"]) {
  test(`selectMutationSetup rejects inherited setup name ${name}`, () => {
    // Arrange
    const parsed = parseMutationConfig({
      schemaVersion: 3,
      setups: { default: {} },
    });
    assert.equal(parsed.kind, "ok");
    if (parsed.kind !== "ok") {
      return;
    }

    // Act
    const selected = selectMutationSetup(parsed.config, name);

    // Assert
    assert.deepEqual(selected, {
      kind: "error",
      message: `unknown mutation setup: ${name}`,
    });
  });
}

test("parseMutationConfigText parses valid JSON config", () => {
  // Act & Assert
  assert.deepEqual(
    parseMutationConfigText(
      JSON.stringify({ schemaVersion: 3, setups: { default: {} } }),
    ),
    {
      kind: "ok",
      config: { schemaVersion: 3, setups: { default: {} } },
    },
  );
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
