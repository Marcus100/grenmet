import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const pnpmPattern = /pnpm .*package.json/u;
const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
// The script calls docker and probes ports; on a busy machine (agents running
// tests in parallel, Docker Desktop busy) it can exceed 60 seconds. The timeout
// is generous so load does not fail it, but every assertion still runs.
const STACK_DOCTOR_TIMEOUT_MS = 180_000;

test("stack doctor recognizes manifest pnpm and names all documented web ports", () => {
  const result = spawnSync(
    "bash",
    [".claude/skills/stack-doctor/scripts/check.sh"],
    { cwd: root, encoding: "utf8", timeout: STACK_DOCTOR_TIMEOUT_MS }
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, pnpmPattern);
  for (const app of ["gaa-admin", "docs", "cms", "elections", "events"])
    assert.match(
      result.stdout,
      new RegExp(`${app} (listening|not reachable)`, "u")
    );
});

const inContainer = existsSync("/.dockerenv");

// Runs the script with stub docker and systemctl binaries first on PATH.
function runWithStubs({ serverOs, nativeActive, desktopMarker }) {
  const dir = mkdtempSync(join(tmpdir(), "stack-doctor-"));
  const stub = (name, body) => {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  stub(
    "docker",
    `case "$1" in
  context) echo default ;;
  info) case "$3" in *Version*) echo 29.0.0 ;; *) echo '${serverOs}' ;; esac ;;
  ps) ;;
esac`
  );
  stub("systemctl", nativeActive ? "exit 0" : "exit 3");
  const marker = join(dir, "desktop-marker");
  if (desktopMarker) writeFileSync(marker, "");
  return spawnSync("bash", [".claude/skills/stack-doctor/scripts/check.sh"], {
    cwd: root,
    encoding: "utf8",
    timeout: STACK_DOCTOR_TIMEOUT_MS,
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      STACK_DOCTOR_DESKTOP_MARKER: marker,
    },
  }).stdout;
}

test("one native Docker Engine in WSL passes", { skip: inContainer }, () => {
  const out = runWithStubs({
    serverOs: "Ubuntu 26.04 LTS",
    nativeActive: true,
    desktopMarker: false,
  });
  assert.match(out, /PASS one Docker engine: native Docker Engine 29\.0\.0/u);
  assert.doesNotMatch(out, /FAIL two Docker engines/u);
});

test("Docker Desktop alone passes", { skip: inContainer }, () => {
  const out = runWithStubs({
    serverOs: "Docker Desktop",
    nativeActive: false,
    desktopMarker: true,
  });
  assert.match(out, /PASS one Docker engine: Docker Desktop 29\.0\.0/u);
});

test("native dockerd plus Docker Desktop fails", { skip: inContainer }, () => {
  for (const serverOs of ["Docker Desktop", "Ubuntu 26.04 LTS"]) {
    const out = runWithStubs({
      serverOs,
      nativeActive: true,
      desktopMarker: true,
    });
    assert.match(out, /FAIL two Docker engines present/u);
  }
});
