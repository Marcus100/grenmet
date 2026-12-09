import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { afterEach } from "node:test";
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
const created = [];
const TOOLS = ["bash", "env", "node", "awk", "grep", "dirname", "timeout", "cat", "uname", "sed"];

// Runs the script with stub binaries first on PATH. noDocker restricts PATH to
// the stub dir (symlinks to the basic tools) so the docker CLI is absent.
function runWithStubs({
  serverOs = "Ubuntu 26.04 LTS",
  nativeActive = false,
  dockerdProcess = false,
  desktopMarker = false,
  desktopContext = false,
  unreachable = false,
  noDocker = false,
}) {
  const dir = mkdtempSync(join(tmpdir(), "stack-doctor-"));
  created.push(dir);
  const stub = (name, body) => {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  if (!noDocker) {
    stub(
      "docker",
      `case "$1" in
  context) if [ "$2" = ls ]; then ${desktopContext ? "echo desktop-linux" : "echo default"}; else echo default; fi ;;
  info) ${unreachable ? "exit 1" : `case "$3" in *Version*) echo 29.0.0 ;; *) echo '${serverOs}' ;; esac`} ;;
  ps) ;;
esac`
    );
  }
  stub("systemctl", nativeActive ? "exit 0" : "exit 3");
  stub("pgrep", dockerdProcess ? "exit 0" : "exit 1");
  const marker = join(dir, "desktop-marker");
  if (desktopMarker) writeFileSync(marker, "");
  let path = `${dir}:${process.env.PATH}`;
  if (noDocker) {
    const bin = join(dir, "bin");
    mkdirSync(bin);
    for (const f of readdirSync(dir)) {
      if (f !== "bin") symlinkSync(join(dir, f), join(bin, f));
    }
    for (const t of TOOLS) {
      const found = spawnSync("sh", ["-c", `command -v ${t}`], {
        encoding: "utf8",
      }).stdout.trim();
      if (found) symlinkSync(found, join(bin, t));
    }
    path = bin;
  }
  return spawnSync("bash", [join(root, ".claude/skills/stack-doctor/scripts/check.sh")], {
    cwd: root,
    encoding: "utf8",
    timeout: STACK_DOCTOR_TIMEOUT_MS,
    env: { ...process.env, PATH: path, STACK_DOCTOR_DESKTOP_MARKER: marker },
  }).stdout;
}

afterEach(() => {
  while (created.length) rmSync(created.pop(), { force: true, recursive: true });
});

const hostTest = (name, fn) => test(name, { skip: inContainer }, fn);

hostTest("one native Docker Engine in WSL passes", () => {
  const out = runWithStubs({ nativeActive: true });
  assert.match(out, /PASS one Docker engine: native Docker Engine 29\.0\.0/u);
  assert.doesNotMatch(out, /FAIL two Docker engines/u);
});

hostTest("Docker Desktop alone passes (detected from docker info, no marker)", () => {
  const out = runWithStubs({ serverOs: "Docker Desktop" });
  assert.match(out, /PASS one Docker engine: Docker Desktop 29\.0\.0/u);
});

hostTest("native dockerd service plus Docker Desktop fails", () => {
  for (const serverOs of ["Docker Desktop", "Ubuntu 26.04 LTS"]) {
    const out = runWithStubs({ serverOs, nativeActive: true, desktopMarker: true });
    assert.match(out, /FAIL two Docker engines present/u);
  }
});

hostTest("dockerd process without systemd plus Docker Desktop fails", () => {
  const out = runWithStubs({ dockerdProcess: true, desktopContext: true });
  assert.match(out, /FAIL two Docker engines present/u);
});

hostTest("unreachable engine fails", () => {
  const out = runWithStubs({ unreachable: true });
  assert.match(out, /FAIL Docker engine is unreachable/u);
});

hostTest("missing docker CLI warns", () => {
  const out = runWithStubs({ noDocker: true });
  assert.match(out, /WARN docker CLI not found on host/u);
});
