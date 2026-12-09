// Tests for the browser-test guard (scripts/testing/check-browser-tests.mjs,
// ADR-0081 step 8) and the repository check that runs it in `test:guardrails`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  compare,
  formatBaseline,
  readBaseline,
  scanRepo,
  scanText,
  stripComments,
} from "../testing/check-browser-tests.mjs";

const BASELINE_ENTRY = /"wait-for-timeout": 1/u;
const TAGGED = 'test("x", { tag: "@journey-sign-in" }, async () => {});\n';

const rules = (name, text) => scanText(name, text).map((hit) => hit.rule);

test("a new waitForTimeout is a violation", () => {
  const text = `${TAGGED}await page.waitForTimeout(1000);\n`;
  assert.deepEqual(scanText("a.spec.ts", text), [
    { rule: "wait-for-timeout", line: 2 },
  ]);
});

test("a committed .only is a violation, for test, describe and nested forms", () => {
  assert.deepEqual(rules("a.spec.ts", `${TAGGED}test.only("x", () => {});`), [
    "only",
  ]);
  assert.deepEqual(
    rules("a.spec.ts", `${TAGGED}test.describe.only("x", () => {});`),
    ["only"]
  );
});

test("CSS and XPath locators are violations; role and label locators are not", () => {
  const bad = [
    'page.locator(".card")',
    "page.locator(`//div`)",
    "page\n  .locator('form button')",
    'page.$("a")',
    'page.waitForSelector("#x")',
  ];
  for (const code of bad) {
    assert.deepEqual(
      rules("a.spec.ts", `${TAGGED}${code};`),
      ["css-locator"],
      code
    );
  }
  const good = [
    'page.getByRole("button", { name: "Save" })',
    'page.getByLabel("Email")',
    'page.getByTestId("price")',
    "page.getByRole('row').locator(page.getByText('x'))",
  ];
  for (const code of good) {
    assert.deepEqual(rules("a.spec.ts", `${TAGGED}${code};`), [], code);
  }
});

test("a spec without a journey tag is a violation; a helper file is not a spec", () => {
  assert.deepEqual(rules("a.spec.ts", 'test("x", () => {});'), ["journey-tag"]);
  assert.deepEqual(rules("helper.ts", 'test("x", () => {});'), []);
  assert.deepEqual(rules("a.spec.ts", TAGGED), []);
  assert.deepEqual(
    rules("a.spec.ts", '// @journey-sign-in\ntest("x", () => {});'),
    ["journey-tag"]
  );
});

test("comments do not hide or cause a violation", () => {
  const text = `${TAGGED}// await page.waitForTimeout(1000);\n/* page.locator(".x") */\nconst url = "http://example.com/a//b";\n`;
  assert.deepEqual(scanText("a.spec.ts", text), []);
  assert.equal(stripComments("a // b\nc").split("\n").length, 2);
});

test("a stray quote in a regular expression cannot swallow the file", () => {
  const text = `${TAGGED}const re = /["']/u;\nawait page.waitForTimeout(5);\n`;
  assert.deepEqual(rules("a.spec.ts", text), ["wait-for-timeout"]);
});

test("the ratchet fails a new hit and a fixed hit that is still listed", () => {
  const found = { "a.spec.ts": [{ rule: "wait-for-timeout", line: 3 }] };
  assert.equal(compare(found, {}).newHits.length, 1);
  assert.equal(
    compare(found, { "a.spec.ts": { "wait-for-timeout": 1 } }).newHits.length,
    0
  );
  const second = {
    "a.spec.ts": [
      { rule: "wait-for-timeout", line: 3 },
      { rule: "wait-for-timeout", line: 9 },
    ],
  };
  assert.equal(
    compare(second, { "a.spec.ts": { "wait-for-timeout": 1 } }).newHits.length,
    1
  );
  assert.equal(
    compare({}, { "a.spec.ts": { "wait-for-timeout": 1 } }).stale.length,
    1
  );
  assert.match(formatBaseline(found), BASELINE_ENTRY);
});

test("scanRepo covers apps/*/*/e2e and tests/staging, and skips build output", () => {
  const root = mkdtempSync(join(tmpdir(), "browser-rules-"));
  const put = (path, text) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  put("apps/web/demo/e2e/a.spec.ts", `${TAGGED}await page.waitForTimeout(1);`);
  put("apps/pwa/demo/e2e/b.spec.ts", TAGGED);
  put("tests/staging/c.spec.ts", 'test("x", () => {});');
  put("apps/web/demo/src/not-a-browser-test.ts", "page.waitForTimeout(1);");
  put("apps/web/demo/e2e/node_modules/pkg/index.ts", "page.waitForTimeout(1);");
  const found = scanRepo(root);
  assert.deepEqual(Object.keys(found).sort(), [
    "apps/web/demo/e2e/a.spec.ts",
    "tests/staging/c.spec.ts",
  ]);
});

test("the repository has no browser-test violation beyond the baseline", () => {
  const problems = compare(scanRepo(), readBaseline());
  assert.deepEqual(
    problems,
    { newHits: [], stale: [] },
    "fix the hit, or after fixing one run: node scripts/testing/check-browser-tests.mjs --update"
  );
});
