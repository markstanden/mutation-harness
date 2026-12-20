// Tests for src/adapters/fs.mts: the filesystem port and its node:fs adapter.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { nodeFs } from "./fs.mts";

// Why use real filesystem here: the fs adapter wraps synchronous node:fs calls; a temp directory exercises the actual wiring and cleans up in finally.
function withTempDir(run: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "mutation-harness-fs-"));
  try {
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("nodeFs writeFile writes UTF-8 content", () => {
  // Arrange
  withTempDir((root) => {
    const path = join(root, "a.txt");

    // Act
    nodeFs.writeFile(path, "héllo\n");

    // Assert
    assert.equal(readFileSync(path, "utf8"), "héllo\n");
  });
});

test("nodeFs readFile returns the file's UTF-8 content", () => {
  // Arrange
  withTempDir((root) => {
    const path = join(root, "a.txt");
    writeFileSync(path, "héllo\n");

    // Act
    const content = nodeFs.readFile(path);

    // Assert
    assert.equal(content, "héllo\n");
  });
});

test("nodeFs exists returns false for a missing path", () => {
  // Arrange
  withTempDir((root) => {
    const missing = join(root, "missing.txt");

    // Act
    const exists = nodeFs.exists(missing);

    // Assert
    assert.equal(exists, false);
  });
});

test("nodeFs mkdir creates nested directories", () => {
  // Arrange
  withTempDir((root) => {
    const nested = join(root, "a", "b");

    // Act
    nodeFs.mkdir(nested);

    // Assert
    assert.equal(nodeFs.exists(nested), true);
  });
});

test("nodeFs copyFile copies a file's content", () => {
  // Arrange
  withTempDir((root) => {
    const from = join(root, "from.txt");
    const to = join(root, "to.txt");
    writeFileSync(from, "copied\n");

    // Act
    nodeFs.copyFile(from, to);

    // Assert
    assert.equal(readFileSync(to, "utf8"), "copied\n");
  });
});
