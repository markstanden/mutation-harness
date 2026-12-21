// Tests for Containerfile.node and Containerfile.dotnet: non-root execution,
// engine-only contents and entrypoint contract.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Why use real filesystem here: the containerfiles are repository contract files read verbatim, resolved from this test module rather than ambient cwd.
function readContainerfile(name: string): string {
  return readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
}

for (const { name, user, base } of [
  {
    name: "Containerfile.node",
    user: "node",
    base: "docker.io/library/node:26-bookworm-slim",
  },
  {
    name: "Containerfile.dotnet",
    user: "app",
    base: "mcr.microsoft.com/dotnet/sdk:10.0",
  },
]) {
  test(`${name} runs as non-root and enters the engine CLI`, () => {
    // Arrange
    const content = readContainerfile(name);

    // Act
    const lines = content.split("\n");

    // Assert
    assert.equal(
      lines.some((line) => line.startsWith(`FROM ${base}`)),
      true,
    );
    assert.equal(lines.includes(`USER ${user}`), true);
    assert.equal(
      lines.includes(
        'ENTRYPOINT ["node", "/opt/mutation-harness/src/cli/main.mts"]',
      ),
      true,
    );
    assert.equal(lines.includes("WORKDIR /work"), true);
    assert.equal(lines.includes("ENV HOME=/tmp"), true);
    assert.equal(
      lines.some((line) => /^USER (root|0)$/u.test(line)),
      false,
    );
  });

  test(`${name} installs git and procps only`, () => {
    // Act
    const content = readContainerfile(name);

    // Assert
    assert.match(
      content,
      /apt-get install -y --no-install-recommends git procps/u,
    );
    assert.match(content, /rm -rf \/var\/lib\/apt\/lists/u);
  });

  test(`${name} copies only the engine and no consumer config or baseline`, () => {
    // Act
    const content = readContainerfile(name);

    // Assert
    assert.match(
      content,
      /COPY package\.json \/opt\/mutation-harness\/package\.json/u,
    );
    assert.match(content, /COPY src \/opt\/mutation-harness\/src/u);
    assert.doesNotMatch(
      content,
      /mutation(?:-harness)?\.config\.json|tools\/mutation|BASELINE\.md|\.mutation-testing/u,
    );
  });

  test(`${name} installs the image-owned Stryker dependency workspace`, () => {
    // Act
    const content = readContainerfile(name);

    // Assert
    assert.match(
      content,
      /COPY image\/package\.json image\/package-lock\.json \/opt\/mutation-harness\/stryker\//u,
    );
    assert.match(
      content,
      /npm ci --prefix \/opt\/mutation-harness\/stryker --omit=dev --no-audit --no-fund/u,
    );
  });
}

function readImageDeps(): {
  manifest: { private?: boolean; dependencies?: Record<string, string> };
  lockfile: {
    packages?: Record<string, { dependencies?: Record<string, string> }>;
  };
} {
  return {
    manifest: JSON.parse(
      readFileSync(new URL("../image/package.json", import.meta.url), "utf8"),
    ) as { private?: boolean; dependencies?: Record<string, string> },
    lockfile: JSON.parse(
      readFileSync(
        new URL("../image/package-lock.json", import.meta.url),
        "utf8",
      ),
    ) as {
      packages?: Record<string, { dependencies?: Record<string, string> }>;
    },
  };
}

test("image dependency manifest pins StrykerJS, both runners, unified TypeScript and Vitest", () => {
  // Act
  const { manifest, lockfile } = readImageDeps();

  // Assert
  assert.equal(manifest.private, true);
  assert.deepEqual(manifest.dependencies, {
    "@stryker-mutator/core": "10.1.1",
    "@stryker-mutator/tap-runner": "10.1.1",
    "@stryker-mutator/vitest-runner": "10.1.1",
    typescript: "6.0.3",
    vitest: "5.1.2",
  });
  assert.deepEqual(
    lockfile.packages?.[""]?.dependencies,
    manifest.dependencies,
  );
});

test("Containerfile.dotnet copies Node and npm from the node image", () => {
  // Act
  const content = readContainerfile("Containerfile.dotnet");

  // Assert
  assert.match(
    content,
    /COPY --from=node \/usr\/local\/bin\/node \/usr\/local\/bin\/node/u,
  );
  assert.match(content, /npm-cli\.js \/usr\/local\/bin\/npm/u);
  assert.match(content, /npx-cli\.js \/usr\/local\/bin\/npx/u);
});
