import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readFileList, riskTier } from "./risk-tier.mjs";

const SCRIPT = fileURLToPath(new URL("./risk-tier.mjs", import.meta.url));
const FILES_USAGE = /--files <path>/u;

const tier = (...files) => riskTier(files).tier;

test("docs, skills and tests only are low risk", () => {
  assert.equal(tier("docs/agents/routines.md"), "low");
  assert.equal(tier(".claude/skills/commit/SKILL.md", "README.md"), "low");
  assert.equal(tier("apps/api/fastapi/tests/hr/test_leave.py"), "low");
  assert.equal(tier("apps/web/gms/src/lib/cms.test.ts"), "low");
});

test("ordinary source changes are standard", () => {
  assert.equal(tier("apps/web/gms/src/app/page.tsx"), "standard");
  assert.equal(tier("apps/api/fastapi/src/hr/service.py"), "standard");
  assert.equal(tier("docs/x.md", "packages/ui/src/lib/utils.ts"), "standard");
});

test("security, data, delivery and dependency surfaces are high", () => {
  for (const file of [
    "apps/api/fastapi/src/auth/policy.py",
    "apps/api/fastapi/src/auth/permissions.py",
    "apps/api/fastapi/alembic/versions/0001_x.py",
    "apps/api/fastapi/src/wxwatch/migrations/versions/0002_y.py",
    "packages/auth/src/server/session.ts",
    "apps/web/auth/src/app/page.tsx",
    ".github/workflows/ci-web.yml",
    "infra/docker/docker-compose.prod.yml",
    "apps/web/gms/Dockerfile",
    ".claude/hooks/protect-files.mjs",
    ".codex/config.toml",
    "package.json",
    "apps/web/gms/package.json",
    "uv.lock",
    "turbo.json",
    "scripts/guardrails/suppression-baseline.json",
    "scripts/guardrails/coverage-baseline.json",
  ])
    assert.equal(tier(file), "high", file);
});

test("one high-risk file makes the whole change high and names it", () => {
  const result = riskTier(["docs/x.md", "uv.lock"]);
  assert.equal(result.tier, "high");
  assert.deepEqual(result.reasons, ["dependencies: uv.lock"]);
});

test("an empty change is standard, never low", () => {
  assert.equal(tier(), "standard");
});

test("a file list drops blank lines and duplicates", () => {
  assert.deepEqual(readFileList("docs/a.md\n\n  docs/a.md\nuv.lock\n"), [
    "docs/a.md",
    "uv.lock",
  ]);
});

test("--files classifies a PR file list without git, as the Labeler runs it", () => {
  const dir = mkdtempSync(join(tmpdir(), "risk-tier-"));
  try {
    const run = (lines) => {
      const list = join(dir, "files.txt");
      writeFileSync(list, lines.join("\n"));
      const result = spawnSync(process.execPath, [SCRIPT, "--files", list], {
        cwd: dir,
        encoding: "utf8",
      });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.split("\n")[0];
    };
    assert.equal(
      run(["docs/x.md", "apps/web/gms/src/x.test.ts"]),
      "risk-tier: low"
    );
    assert.equal(run(["apps/web/gms/src/app/page.tsx"]), "risk-tier: standard");
    // A rename out of a high-risk path lists the old name too, so it stays high.
    assert.equal(
      run(["docs/moved.yml", ".github/workflows/ci-web.yml"]),
      "risk-tier: high"
    );
    assert.equal(run([]), "risk-tier: standard");
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("--files without a path is a usage error", () => {
  const result = spawnSync(process.execPath, [SCRIPT, "--files"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, FILES_USAGE);
});
