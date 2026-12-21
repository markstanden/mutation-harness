// Tests for src/core/mutation-config-references.mts: repo-aware config
// validation owned by the harness (paths, vitest config and .defined.json
// coverage alignment) over injected filesystem effects.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { MutationConfig } from "./mutation-config.mts";
import {
  validateMutationConfigReferences,
  type MutationReferenceIo,
} from "./mutation-config-references.mts";

const CONFIG: MutationConfig = {
  schemaVersion: 3,
  setup: "default",
  coverage: { command: "npm run test:coverage" },
  stryker: {
    cwd: "frontend",
    runner: "vitest",
    vitestConfigFile: "frontend/vitest.config.ts",
    mutate: ["src/**/*.ts"],
  },
  dotnet: [
    {
      name: "Core",
      testProjectDir: "tests/Core.Tests",
      strykerConfig: { "stryker-config": { project: "Core.csproj" } },
    },
  ],
};

const DEFINED = JSON.stringify({
  coverage: { node: { command: "npm run test:coverage" } },
});

function fakeIo({
  root = "/repo",
  files = {
    "/repo": "",
    "/repo/frontend": "",
    "/repo/frontend/vitest.config.ts": "",
    "/repo/tests/Core.Tests": "",
    "/repo/.defined.json": DEFINED,
  } as Record<string, string>,
  readThrows = false,
}: {
  root?: string;
  files?: Record<string, string>;
  readThrows?: boolean;
} = {}): MutationReferenceIo {
  return {
    root,
    exists: (path) => Object.hasOwn(files, path),
    readFile: (path) => {
      if (readThrows) {
        throw new Error("denied");
      }
      return files[path] as string;
    },
  };
}

test("validateMutationConfigReferences accepts a minimal config with no references", () => {
  // Act & Assert
  assert.equal(
    validateMutationConfigReferences(
      { schemaVersion: 3, setup: "default" },
      fakeIo(),
    ),
    null,
  );
});

test("validateMutationConfigReferences accepts matching paths and defined coverage", () => {
  // Act & Assert
  assert.equal(validateMutationConfigReferences(CONFIG, fakeIo()), null);
});

test("validateMutationConfigReferences skips coverage alignment when .defined.json is absent", () => {
  // Arrange
  const io = fakeIo({
    files: {
      "/repo": "",
      "/repo/frontend": "",
      "/repo/frontend/vitest.config.ts": "",
      "/repo/tests/Core.Tests": "",
    },
  });

  // Act & Assert
  assert.equal(validateMutationConfigReferences(CONFIG, io), null);
});

// Why not use property here: fixed path-escape boundary cases, not a generated range law.
const UNSAFE_CWD = ["../outside", "/absolute", "frontend/../../escape"];

for (const cwd of UNSAFE_CWD) {
  test(`validateMutationConfigReferences rejects cwd ${JSON.stringify(cwd)} outside the repository`, () => {
    // Arrange
    const config: MutationConfig = {
      schemaVersion: 3,
      setup: "default",
      stryker: {
        cwd,
        runner: "tap",
        testGlobs: ["*.test.ts"],
        mutate: ["src/**"],
      },
    };

    // Act
    const message = validateMutationConfigReferences(config, fakeIo());

    // Assert
    assert.equal(message, "stryker.cwd must stay inside the repository");
  });
}

test("validateMutationConfigReferences reports a missing stryker cwd path", () => {
  // Arrange
  const config: MutationConfig = {
    schemaVersion: 3,
    setup: "default",
    stryker: {
      cwd: "missing",
      runner: "tap",
      testGlobs: ["*.test.ts"],
      mutate: ["src/**"],
    },
  };

  // Act
  const message = validateMutationConfigReferences(config, fakeIo());

  // Assert
  assert.equal(message, "missing stryker.cwd path missing");
});

test("validateMutationConfigReferences rejects a vitest config path outside the repository", () => {
  // Arrange
  const config: MutationConfig = {
    schemaVersion: 3,
    setup: "default",
    stryker: {
      cwd: ".",
      runner: "vitest",
      vitestConfigFile: "../vitest.config.ts",
      mutate: ["src/**"],
    },
  };

  // Act
  const message = validateMutationConfigReferences(config, fakeIo());

  // Assert
  assert.equal(
    message,
    "stryker.vitestConfigFile must stay inside the repository",
  );
});

test("validateMutationConfigReferences reports a missing vitest config file", () => {
  // Arrange
  const config: MutationConfig = {
    schemaVersion: 3,
    setup: "default",
    stryker: {
      cwd: ".",
      runner: "vitest",
      vitestConfigFile: "vitest.config.ts",
      mutate: ["src/**"],
    },
  };

  // Act
  const message = validateMutationConfigReferences(config, fakeIo());

  // Assert
  assert.equal(message, "missing vitest config file vitest.config.ts");
});

test("validateMutationConfigReferences rejects a dotnet testProjectDir outside the repository", () => {
  // Arrange
  const config: MutationConfig = {
    schemaVersion: 3,
    setup: "default",
    dotnet: [
      {
        name: "Core",
        testProjectDir: "../tests",
        strykerConfig: { "stryker-config": {} },
      },
    ],
  };

  // Act
  const message = validateMutationConfigReferences(config, fakeIo());

  // Assert
  assert.equal(
    message,
    "dotnet[0].testProjectDir must stay inside the repository",
  );
});

test("validateMutationConfigReferences reports a missing dotnet testProjectDir", () => {
  // Arrange
  const config: MutationConfig = {
    schemaVersion: 3,
    setup: "default",
    dotnet: [
      {
        name: "Core",
        testProjectDir: "tests/Missing.Tests",
        strykerConfig: { "stryker-config": {} },
      },
    ],
  };

  // Act
  const message = validateMutationConfigReferences(config, fakeIo());

  // Assert
  assert.equal(message, "missing dotnet testProjectDir tests/Missing.Tests");
});

test("validateMutationConfigReferences rejects a coverage command that differs from .defined.json", () => {
  // Arrange
  const io = fakeIo({
    files: {
      "/repo": "",
      "/repo/frontend": "",
      "/repo/frontend/vitest.config.ts": "",
      "/repo/tests/Core.Tests": "",
      "/repo/.defined.json": JSON.stringify({
        coverage: { node: { command: "npm test" } },
      }),
    },
  });

  // Act
  const message = validateMutationConfigReferences(CONFIG, io);

  // Assert
  assert.equal(
    message,
    "coverage.command must match .defined.json coverage.node.command",
  );
});

test("validateMutationConfigReferences reports malformed .defined.json JSON", () => {
  // Arrange
  const io = fakeIo({
    files: {
      "/repo": "",
      "/repo/frontend": "",
      "/repo/frontend/vitest.config.ts": "",
      "/repo/tests/Core.Tests": "",
      "/repo/.defined.json": "{not json",
    },
  });

  // Act
  const message = validateMutationConfigReferences(CONFIG, io);

  // Assert
  assert.equal(message?.startsWith("invalid .defined.json: "), true);
});

test("validateMutationConfigReferences reports an unreadable .defined.json", () => {
  // Arrange
  const io = fakeIo({ readThrows: true });

  // Act
  const message = validateMutationConfigReferences(CONFIG, io);

  // Assert
  assert.equal(message, "invalid .defined.json: Error: denied");
});

test("validateMutationConfigReferences accepts a root path with trailing slashes", () => {
  // Arrange
  const io = fakeIo({
    root: "/repo/",
    files: {
      "/repo/frontend": "",
      "/repo/frontend/vitest.config.ts": "",
      "/repo/tests/Core.Tests": "",
    },
  });

  // Act & Assert
  assert.equal(validateMutationConfigReferences(CONFIG, io), null);
});

// Why not use property here: fixed malformed .defined.json shapes covering each defensive guard.
const MALFORMED_DEFINED_CASES = [
  { scenario: "null", content: "null" },
  { scenario: "an array", content: "[]" },
  { scenario: "missing coverage", content: "{}" },
  { scenario: "null coverage", content: '{"coverage":null}' },
  { scenario: "null node coverage", content: '{"coverage":{"node":null}}' },
  { scenario: "missing node command", content: '{"coverage":{"node":{}}}' },
];

for (const row of MALFORMED_DEFINED_CASES) {
  test(`validateMutationConfigReferences rejects .defined.json with ${row.scenario}`, () => {
    // Arrange
    const io = fakeIo({
      files: {
        "/repo": "",
        "/repo/frontend": "",
        "/repo/frontend/vitest.config.ts": "",
        "/repo/tests/Core.Tests": "",
        "/repo/.defined.json": row.content,
      },
    });

    // Act
    const message = validateMutationConfigReferences(CONFIG, io);

    // Assert
    assert.equal(
      message,
      "coverage.command must match .defined.json coverage.node.command",
    );
  });
}
