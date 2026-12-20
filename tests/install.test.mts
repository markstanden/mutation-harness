// Tests for cli/install.sh: the checked launcher install path, driven with
// fixture copies of the real cli files and fake git/curl on PATH.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  cp,
  mkdtemp,
  mkdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const CLI_DIR = import.meta.dirname;
const LAUNCHER = resolve(CLI_DIR, "..", "cli", "mutation-harness");
const INSTALL_SH = resolve(CLI_DIR, "..", "cli", "install.sh");
const BASH = "/bin/bash";

const REV = "v1.2.3";
const REV_LATEST = "v2.0.0";
const SHA = "3f9c1a2" + "0".repeat(33);

interface Fixture {
  normal: string;
  home: string;
  bin: string;
  checkout: string;
  standalone: string;
  remote: string;
}

interface InstallRun {
  status: number;
  stdout: string;
  stderr: string;
}

async function makeFixture(): Promise<Fixture> {
  const normal = await mkdtemp(join(tmpdir(), "mutation-harness-install-"));
  const home = join(normal, "home");
  const bin = join(normal, "bin");
  const checkout = join(normal, "checkout");
  const standalone = join(normal, "standalone");
  const remote = join(normal, "remote");
  await mkdir(home);
  await mkdir(bin);
  await mkdir(join(checkout, "cli"), { recursive: true });
  await mkdir(standalone);
  await mkdir(remote);
  for (const file of ["mutation-harness", "install.sh"]) {
    await cp(join(CLI_DIR, "..", "cli", file), join(checkout, "cli", file));
  }
  await writeFile(join(standalone, "install.sh"), await readFile(INSTALL_SH));
  return { normal, home, bin, checkout, standalone, remote };
}

async function withFixture<T>(fn: (f: Fixture) => Promise<T>): Promise<T> {
  const fixture = await makeFixture();
  try {
    return await fn(fixture);
  } finally {
    await rm(fixture.normal, { recursive: true, force: true });
  }
}

async function writeExecutable(path: string, script: string): Promise<void> {
  await writeFile(path, script);
  await chmod(path, 0o755);
}

async function fakeGit(bin: string): Promise<void> {
  await writeExecutable(
    join(bin, "git"),
    `#!/usr/bin/env bash
case "$*" in
    *"ls-remote"*)
        if [[ -n "\${FAKE_GIT_REMOTE:-}" ]]; then
            printf '%s\\n' "\${FAKE_GIT_REMOTE}"
            exit 0
        fi
        exit 1
        ;;
    *"rev-parse --show-toplevel"*)
        if [[ -n "\${FAKE_GIT_TOPLEVEL:-}" ]] && [[ "$*" == *"\${FAKE_GIT_TOPLEVEL}"* ]]; then
            echo "\${FAKE_GIT_TOPLEVEL}"
            exit 0
        fi
        exit 1
        ;;
    *"rev-parse --verify"*)
        echo "${SHA}"
        exit 0
        ;;
    *"rev-parse HEAD"*)
        echo "${SHA}"
        exit 0
        ;;
esac
exit 1
`,
  );
}

async function fakeCurl(bin: string): Promise<void> {
  await writeExecutable(
    join(bin, "curl"),
    `#!/usr/bin/env bash
dest=""
url=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        -o)
            dest="$2"
            shift 2
            ;;
        -*)
            shift
            ;;
        *)
            url="$1"
            shift
            ;;
    esac
done
if [[ -z "\${dest}" || -z "\${url}" ]]; then
    exit 1
fi
case "\${url}" in
    */cli/install.sh)
        if [[ -z "\${FAKE_REMOTE_INSTALLER:-}" ]]; then exit 1; fi
        cp "\${FAKE_REMOTE_INSTALLER}" "\${dest}"
        ;;
    */cli/mutation-harness)
        if [[ -z "\${FAKE_REMOTE_LAUNCHER:-}" ]]; then exit 1; fi
        cp "\${FAKE_REMOTE_LAUNCHER}" "\${dest}"
        ;;
    *)
        exit 1
        ;;
esac
`,
  );
}

async function runInstall({
  fixture,
  script,
  args,
  env = {},
}: {
  fixture: Fixture;
  script: string;
  args: string[];
  env?: Record<string, string>;
}): Promise<InstallRun> {
  const result = spawnSync(BASH, [script, ...args], {
    cwd: fixture.normal,
    encoding: "utf8",
    env: {
      HOME: fixture.home,
      PATH: `${fixture.bin}:/usr/bin:/bin`,
      ...env,
    },
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

const checkoutScript = (fixture: Fixture): string =>
  join(fixture.checkout, "cli", "install.sh");
const standaloneScript = (fixture: Fixture): string =>
  join(fixture.standalone, "install.sh");
const installedPath = (fixture: Fixture): string =>
  join(fixture.bin, "mutation-harness");

async function serveRelease(
  fixture: Fixture,
  {
    launcher,
    installer,
  }: { launcher?: string | Buffer; installer?: string | Buffer } = {},
): Promise<Record<string, string>> {
  const servedLauncher = join(fixture.remote, "mutation-harness");
  const servedInstaller = join(fixture.remote, "install.sh");
  await writeFile(servedLauncher, launcher ?? (await readFile(LAUNCHER)));
  await writeFile(servedInstaller, installer ?? (await readFile(INSTALL_SH)));
  return {
    FAKE_REMOTE_LAUNCHER: servedLauncher,
    FAKE_REMOTE_INSTALLER: servedInstaller,
  };
}

test("installer bakes the release tag into the launcher", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);
    await fakeCurl(fixture.bin);
    const remote = await serveRelease(fixture);

    // Act
    const result = await runInstall({
      fixture,
      script: checkoutScript(fixture),
      args: ["--rev", REV],
      env: {
        MUTATION_HARNESS_BIN_DIR: fixture.bin,
        FAKE_GIT_TOPLEVEL: fixture.checkout,
        ...remote,
      },
    });

    // Assert
    assert.equal(result.status, 0, result.stderr);
    const target = installedPath(fixture);
    const content = await readFile(target, "utf8");
    assert.ok(content.includes(`LAUNCHER_REV="${REV}"`));
  });
});

test("installer writes an executable launcher", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);
    await fakeCurl(fixture.bin);
    const remote = await serveRelease(fixture);

    // Act
    const result = await runInstall({
      fixture,
      script: checkoutScript(fixture),
      args: ["--rev", REV],
      env: {
        MUTATION_HARNESS_BIN_DIR: fixture.bin,
        FAKE_GIT_TOPLEVEL: fixture.checkout,
        ...remote,
      },
    });

    // Assert
    assert.equal(result.status, 0, result.stderr);
    assert.equal((await stat(installedPath(fixture))).mode & 0o777, 0o755);
  });
});

// Why use process-spawn here: the installed launcher is spawned after install,
// because the baked revision it reports is the behaviour.
test("the installed launcher reports the baked release tag", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);
    await fakeCurl(fixture.bin);
    const remote = await serveRelease(fixture);
    await runInstall({
      fixture,
      script: checkoutScript(fixture),
      args: ["--rev", REV],
      env: {
        MUTATION_HARNESS_BIN_DIR: fixture.bin,
        FAKE_GIT_TOPLEVEL: fixture.checkout,
        ...remote,
      },
    });

    // Act
    const version = spawnSync(installedPath(fixture), ["--version"], {
      encoding: "utf8",
      env: {
        HOME: fixture.home,
        PATH: `${fixture.bin}:/usr/bin:/bin`,
        FAKE_GIT_TOPLEVEL: "",
      },
    });

    // Assert
    assert.equal(version.status, 0);
    assert.match(
      version.stdout,
      new RegExp(`^mutation-harness ${REV}\\n`, "u"),
    );
  });
});

test("installs the launcher from a hex revision", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);

    // Act
    const result = await runInstall({
      fixture,
      script: checkoutScript(fixture),
      args: ["--rev", SHA],
      env: {
        MUTATION_HARNESS_BIN_DIR: fixture.bin,
        FAKE_GIT_TOPLEVEL: fixture.checkout,
      },
    });

    // Assert
    assert.equal(result.status, 0, result.stderr);
    assert.ok(
      (await readFile(installedPath(fixture), "utf8")).includes(
        `LAUNCHER_REV="${SHA}"`,
      ),
    );
  });
});

test("re-running with the same revision is a no-op", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);
    await fakeCurl(fixture.bin);
    const remote = await serveRelease(fixture);
    const env = {
      MUTATION_HARNESS_BIN_DIR: fixture.bin,
      FAKE_GIT_TOPLEVEL: fixture.checkout,
      ...remote,
    };
    const args = ["--rev", REV];
    await runInstall({
      fixture,
      script: checkoutScript(fixture),
      args,
      env,
    });
    const before = await readFile(installedPath(fixture), "utf8");

    // Act
    const second = await runInstall({
      fixture,
      script: checkoutScript(fixture),
      args,
      env,
    });

    // Assert
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /already current/u);
    assert.equal(await readFile(installedPath(fixture), "utf8"), before);
  });
});

test("refuses a launcher that does not match the installer checksum", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);
    await fakeCurl(fixture.bin);
    const remote = await serveRelease(fixture, {
      launcher: `${await readFile(LAUNCHER, "utf8")}\n# tampered\n`,
    });

    // Act
    const result = await runInstall({
      fixture,
      script: checkoutScript(fixture),
      args: ["--rev", REV],
      env: {
        MUTATION_HARNESS_BIN_DIR: fixture.bin,
        FAKE_GIT_TOPLEVEL: fixture.checkout,
        ...remote,
      },
    });

    // Assert
    assert.equal(result.status, 1);
    assert.match(result.stderr, /checksum mismatch/u);
    await assert.rejects(stat(installedPath(fixture)));
  });
});

test("downloads the launcher at the latest release tag", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);
    await fakeCurl(fixture.bin);
    const served = join(fixture.remote, "mutation-harness");
    await writeFile(served, await readFile(LAUNCHER));

    // Act
    const result = await runInstall({
      fixture,
      script: standaloneScript(fixture),
      args: [],
      env: {
        MUTATION_HARNESS_BIN_DIR: fixture.bin,
        FAKE_GIT_REMOTE: `1111111111111111111111111111111111111111\trefs/tags/${REV_LATEST}`,
        FAKE_REMOTE_LAUNCHER: served,
        FAKE_REMOTE_INSTALLER: join(fixture.checkout, "cli", "install.sh"),
      },
    });

    // Assert
    assert.equal(result.status, 0, result.stderr);
    assert.ok(
      (await readFile(installedPath(fixture), "utf8")).includes(
        `LAUNCHER_REV="${REV_LATEST}"`,
      ),
    );
  });
});

// Why not use property here: fixed malformed revision strings pin the installer's accepted grammar boundaries.
for (const invalid of ["not-a-sha", "v1.2", "v1.2.3.4", "latest"]) {
  test(`rejects malformed revision ${JSON.stringify(invalid)}`, async () => {
    await withFixture(async (fixture) => {
      // Arrange
      await fakeGit(fixture.bin);

      // Act
      const result = await runInstall({
        fixture,
        script: checkoutScript(fixture),
        args: ["--rev", invalid],
        env: {
          MUTATION_HARNESS_BIN_DIR: fixture.bin,
          FAKE_GIT_TOPLEVEL: fixture.checkout,
        },
      });

      // Assert
      assert.equal(result.status, 1);
      assert.match(result.stderr, /invalid revision/u);
    });
  });
}

test("installer --help prints usage", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);

    // Act
    const result = await runInstall({
      fixture,
      script: checkoutScript(fixture),
      args: ["--help"],
    });

    // Assert
    assert.equal(result.status, 0);
    assert.match(result.stderr, /^usage: install\.sh /u);
  });
});

test("installer rejects --rev without a value", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);

    // Act
    const result = await runInstall({
      fixture,
      script: checkoutScript(fixture),
      args: ["--rev"],
    });

    // Assert
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--rev requires a value/u);
  });
});

test("installer fails when no release tag resolves", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);

    // Act
    const result = await runInstall({
      fixture,
      script: standaloneScript(fixture),
      args: [],
      env: { MUTATION_HARNESS_BIN_DIR: fixture.bin },
    });

    // Assert
    assert.equal(result.status, 1);
    assert.match(result.stderr, /cannot resolve a release tag/u);
  });
});

test("installer rejects an empty --rev= value", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);

    // Act
    const result = await runInstall({
      fixture,
      script: checkoutScript(fixture),
      args: ["--rev="],
      env: {
        MUTATION_HARNESS_BIN_DIR: fixture.bin,
        FAKE_GIT_TOPLEVEL: fixture.checkout,
      },
    });

    // Assert
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--rev requires a value/u);
  });
});

test("installer honours MUTATION_HARNESS_REV", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);
    await fakeCurl(fixture.bin);
    const remote = await serveRelease(fixture);

    // Act
    const result = await runInstall({
      fixture,
      script: checkoutScript(fixture),
      args: [],
      env: {
        MUTATION_HARNESS_BIN_DIR: fixture.bin,
        FAKE_GIT_TOPLEVEL: fixture.checkout,
        MUTATION_HARNESS_REV: REV,
        ...remote,
      },
    });

    // Assert
    assert.equal(result.status, 0, result.stderr);
    assert.ok(
      (await readFile(installedPath(fixture), "utf8")).includes(
        `LAUNCHER_REV="${REV}"`,
      ),
    );
  });
});

test("installer rejects an unknown argument with exit two", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);

    // Act
    const result = await runInstall({
      fixture,
      script: checkoutScript(fixture),
      args: ["--wat"],
    });

    // Assert
    assert.equal(result.status, 2);
  });
});

test("installer uses checkout HEAD when no revision is given", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);

    // Act
    const result = await runInstall({
      fixture,
      script: checkoutScript(fixture),
      args: [],
      env: {
        MUTATION_HARNESS_BIN_DIR: fixture.bin,
        FAKE_GIT_TOPLEVEL: fixture.checkout,
      },
    });

    // Assert
    assert.equal(result.status, 0, result.stderr);
    assert.ok(
      (await readFile(installedPath(fixture), "utf8")).includes(
        `LAUNCHER_REV="${SHA}"`,
      ),
    );
  });
});

test("installer uses the checkout launcher for a short HEAD revision", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);
    const short = SHA.slice(0, 7);

    // Act
    const result = await runInstall({
      fixture,
      script: checkoutScript(fixture),
      args: ["--rev", short],
      env: {
        MUTATION_HARNESS_BIN_DIR: fixture.bin,
        FAKE_GIT_TOPLEVEL: fixture.checkout,
      },
    });

    // Assert
    assert.equal(result.status, 0, result.stderr);
    assert.ok(
      (await readFile(installedPath(fixture), "utf8")).includes(
        `LAUNCHER_REV="${short}"`,
      ),
    );
  });
});

test("installer chooses the highest numeric release tag from unordered output", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);
    await fakeCurl(fixture.bin);
    const remote = await serveRelease(fixture);

    // Act
    const result = await runInstall({
      fixture,
      script: standaloneScript(fixture),
      args: [],
      env: {
        MUTATION_HARNESS_BIN_DIR: fixture.bin,
        FAKE_GIT_REMOTE:
          "aaa\trefs/tags/vnext\nbbb\trefs/tags/v1.2.0\nccc\trefs/tags/v1.10.0\nddd\trefs/tags/v2.0.0-rc1",
        ...remote,
      },
    });

    // Assert
    assert.equal(result.status, 0, result.stderr);
    assert.ok(
      (await readFile(installedPath(fixture), "utf8")).includes(
        'LAUNCHER_REV="v1.10.0"',
      ),
    );
  });
});

test("installer downloads an explicit revision instead of the checkout copy", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);
    await fakeCurl(fixture.bin);
    const tampered = join(fixture.checkout, "cli", "mutation-harness");
    await writeFile(
      tampered,
      `${await readFile(LAUNCHER, "utf8")}\n# tampered checkout\n`,
    );
    const servedLauncher = join(fixture.remote, "mutation-harness");
    const servedInstaller = join(fixture.remote, "install.sh");
    await writeFile(servedLauncher, await readFile(LAUNCHER));
    await writeFile(servedInstaller, await readFile(INSTALL_SH));

    // Act
    const result = await runInstall({
      fixture,
      script: checkoutScript(fixture),
      args: ["--rev", REV_LATEST],
      env: {
        MUTATION_HARNESS_BIN_DIR: fixture.bin,
        FAKE_GIT_TOPLEVEL: fixture.checkout,
        FAKE_REMOTE_LAUNCHER: servedLauncher,
        FAKE_REMOTE_INSTALLER: servedInstaller,
      },
    });

    // Assert
    assert.equal(result.status, 0, result.stderr);
    assert.ok(
      (await readFile(installedPath(fixture), "utf8")).includes(
        `LAUNCHER_REV="${REV_LATEST}"`,
      ),
    );
  });
});

test("installer verifies a standalone latest tag against that tag's installer", async () => {
  await withFixture(async (fixture) => {
    // Arrange
    await fakeGit(fixture.bin);
    await fakeCurl(fixture.bin);
    const newerInstaller = join(fixture.standalone, "install.sh");
    const staleChecksum = await readFile(INSTALL_SH, "utf8");
    await writeFile(
      newerInstaller,
      staleChecksum.replace(
        /^LAUNCHER_SHA256="[0-9a-f]{64}"$/mu,
        `LAUNCHER_SHA256="${"f".repeat(64)}"`,
      ),
    );
    const servedLauncher = join(fixture.remote, "mutation-harness");
    const servedInstaller = join(fixture.remote, "install.sh");
    await writeFile(servedLauncher, await readFile(LAUNCHER));
    await writeFile(servedInstaller, await readFile(INSTALL_SH));

    // Act
    const result = await runInstall({
      fixture,
      script: newerInstaller,
      args: [],
      env: {
        MUTATION_HARNESS_BIN_DIR: fixture.bin,
        FAKE_GIT_REMOTE: `1111111111111111111111111111111111111111\trefs/tags/${REV_LATEST}`,
        FAKE_REMOTE_LAUNCHER: servedLauncher,
        FAKE_REMOTE_INSTALLER: servedInstaller,
      },
    });

    // Assert
    assert.equal(result.status, 0, result.stderr);
    assert.ok(
      (await readFile(installedPath(fixture), "utf8")).includes(
        `LAUNCHER_REV="${REV_LATEST}"`,
      ),
    );
  });
});

test("the embedded checksum matches cli/mutation-harness", async () => {
  // Arrange
  const expected = createHash("sha256")
    .update(await readFile(LAUNCHER))
    .digest("hex");
  const script = await readFile(INSTALL_SH, "utf8");

  // Act
  const match = /^LAUNCHER_SHA256="([0-9a-f]{64})"$/mu.exec(script);

  // Assert
  assert.ok(match, "install.sh must declare LAUNCHER_SHA256");
  assert.equal(
    match[1],
    expected,
    "cli/mutation-harness changed: update LAUNCHER_SHA256 in cli/install.sh",
  );
});
