// Tests for src/adapters/subprocess.mts: the subprocess port and spawnSync adapter.

import assert from "node:assert/strict";
import { test } from "node:test";

import { nodeSubprocess } from "./subprocess.mts";

// Why use real subprocess here: the subprocess adapter wraps spawnSync; a fixed shell command proves capture, status and spawn-error mapping without external tools.
test("nodeSubprocess run captures stdout and status from a successful command", () => {
  // Act
  const result = nodeSubprocess.run("/bin/echo", ["hello"]);

  // Assert
  assert.deepEqual(result, {
    status: 0,
    stdout: "hello\n",
    stderr: "",
  });
});

// Why use real subprocess here: the subprocess adapter wraps spawnSync; a fixed shell command proves stderr capture and failing status propagation.
test("nodeSubprocess run captures stderr and non-zero status", () => {
  // Act
  const result = nodeSubprocess.run("/bin/sh", ["-c", "echo err >&2; exit 3"]);

  // Assert
  assert.deepEqual(result, {
    status: 3,
    stdout: "",
    stderr: "err\n",
  });
});

// Why use real subprocess here: the subprocess adapter wraps spawnSync; a missing fixed binary proves spawn-error diagnostics.
test("nodeSubprocess run reports a spawn error for a missing binary", () => {
  // Act
  const result = nodeSubprocess.run(
    "/nonexistent/mutation-harness-missing",
    [],
  );

  // Assert
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "");
  assert.match(result.error ?? "", /ENOENT/u);
});

// Why use real subprocess here: the subprocess adapter wraps spawnSync; stream mode inherits stdio and must return empty captured strings.
test("nodeSubprocess run returns empty output when streaming", () => {
  // Act
  const result = nodeSubprocess.run("/bin/true", [], { stream: true });

  // Assert
  assert.deepEqual(result, {
    status: 0,
    stdout: "",
    stderr: "",
  });
});

// Why use real subprocess here: the subprocess adapter wraps spawnSync; a self-signalling shell proves signal termination maps to a non-zero status.
test("nodeSubprocess run maps a signal-terminated process to status one", () => {
  // Act
  const result = nodeSubprocess.run("/bin/sh", ["-c", "kill -TERM $$"]);

  // Assert
  assert.equal(result.status, 1);
});
