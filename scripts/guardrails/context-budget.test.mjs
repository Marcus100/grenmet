// Size budget for what every agent session loads before it starts work (#2765):
// the root AGENTS.md plus every skill description. Both clients load these on
// every session, so growth costs every task. Over budget: move the detail into
// the nested AGENTS.md, skill or docs/agents page that the job already reads and
// leave a one-line pointer. Do not raise the budget to fit new text.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DESCRIPTION_LINE = /^description:\s*(.*)$/mu;

// Measured 6 Dec 2026 after slice 1: AGENTS.md 9,930 bytes + descriptions
// 6,751 bytes = 16,681 bytes. The budget is about 10% above.
export const BUDGET_BYTES = 18_350;
export const ROOT_AGENTS_MAX_BYTES = 10_900;

const bytes = (text) => Buffer.byteLength(text, "utf8");

function descriptionBytes() {
  const skillsRoot = join(repoRoot, ".claude", "skills");
  let total = 0;
  for (const entry of readdirSync(skillsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const text = readFileSync(join(skillsRoot, entry.name, "SKILL.md"), "utf8");
    const match = DESCRIPTION_LINE.exec(text);
    assert.ok(match, `${entry.name}: SKILL.md has no description`);
    total += bytes(match[1]);
  }
  return total;
}

test("root AGENTS.md stays a map", () => {
  const size = bytes(readFileSync(join(repoRoot, "AGENTS.md"), "utf8"));
  assert.ok(
    size <= ROOT_AGENTS_MAX_BYTES,
    `AGENTS.md is ${size} bytes, over ${ROOT_AGENTS_MAX_BYTES}: move job-specific detail to a nested AGENTS.md, skill or docs/agents page`
  );
});

test("root AGENTS.md plus skill descriptions fit the always-loaded budget", () => {
  const agents = bytes(readFileSync(join(repoRoot, "AGENTS.md"), "utf8"));
  const descriptions = descriptionBytes();
  assert.ok(
    agents + descriptions <= BUDGET_BYTES,
    `AGENTS.md (${agents}) + skill descriptions (${descriptions}) = ${agents + descriptions} bytes, over the ${BUDGET_BYTES}-byte budget`
  );
});

// Rules Codex and Claude must load from the root map on every session; the byte
// budget must never be met by moving them out (review of #2777).
const MUST_STAY_IN_ROOT = [
  [/require_permission/u, "org/admin routes use require_permission"],
  [/src\/auth\/permissions\.py/u, "permission keys are registered"],
  [/ADR-0025/u, "route zones"],
  [/@barrelsgd\/api-client/u, "API types only from the generated client"],
  [/never hand-write/iu, "no hand-written API types"],
  [/personal data in Sentry/u, "no personal data in Sentry"],
  [/@sentry\/nextjs/u, "no @sentry/nextjs in shared packages"],
  [/teach one concept at a time/u, "teaching style"],
  [/security-reviewer/u, "risk:high and agent-rules security review"],
  [/Enforcement files[\s\S]{0,200}?owner-merge/u, "enforcement files are owner-merge"],
  [/Security review: no open findings/u, "agent-rules merge line"],
  [/promote-staging\.yml/u, "staging promotion is automatic"],
];

test("rules every session must load stay in the root AGENTS.md", () => {
  const text = readFileSync(join(repoRoot, "AGENTS.md"), "utf8");
  for (const [pattern, meaning] of MUST_STAY_IN_ROOT) {
    assert.match(text, pattern, `AGENTS.md lost a rule: ${meaning}`);
  }
});
