// Fails when a workflow or composite action holds a mangled GitHub expression.
// PR #2771 committed nine lines where an unquoted heredoc had turned `${{` into
// `DD{` or similar. Prose rules did not stop it; this check does.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIX =
  "write workflow files with the Edit tool or a quoted heredoc (<<'EOF')";

const CONTEXT_WORDS =
  "github|secrets|env|matrix|inputs|needs|steps|vars|runner|job|fromJSON|toJSON|format|contains|startsWith|hashFiles|success|failure|always";
const BARE_OPEN = new RegExp(`(^|[^$])\\{\\{\\s*(${CONTEXT_WORDS})\\b`, "u");

/**
 * Problems in a file's text, as { line, problem }. Expressions may span lines
 * (a `${{` on one line closed by `}}` on a later one), so state carries over.
 * Docker Go templates (`{{.Names}}`) and JSON are balanced and not flagged.
 */
export function mangledProblems(text) {
  const found = [];
  let open = false;
  text.split("\n").forEach((line, index) => {
    const add = (problem) => found.push({ line: index + 1, problem });
    if (line.includes("DD{")) add("contains 'DD{'");
    if (/\$\s+\{\{?/u.test(line) || /\$\{\s+\{/u.test(line)) {
      add("contains '${ {'");
    }
    let rest = "";
    let i = 0;
    while (i < line.length) {
      if (!open && line.startsWith("${{", i)) {
        open = true;
        i += 3;
      } else if (open && line.startsWith("}}", i)) {
        open = false;
        i += 2;
      } else {
        if (!open) rest += line[i];
        i += 1;
      }
    }
    if (!open) {
      const closers = (rest.match(/\}/gu) ?? []).length;
      const openers = (rest.match(/\{/gu) ?? []).length;
      if (closers > openers && rest.includes("}}")) {
        add("has '}}' without a matching '${{'");
      }
    }
    if (BARE_OPEN.test(rest)) add("has '{{' not preceded by '$'");
  });
  return found;
}

function actionFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return actionFiles(full);
    return /^action\.ya?ml$/u.test(entry.name) ? [full] : [];
  });
}

function targetFiles() {
  const workflows = join(repoRoot, ".github", "workflows");
  const flows = existsSync(workflows)
    ? readdirSync(workflows)
        .filter((name) => /\.ya?ml$/u.test(name))
        .map((name) => join(workflows, name))
    : [];
  return [...flows, ...actionFiles(join(repoRoot, ".github", "actions"))];
}

test("detector flags the mangled forms", () => {
  assert.ok(mangledProblems("if: DD{ github.event_name }}").length > 0);
  assert.ok(mangledProblems("if: ${ { github.ref }}").length > 0);
  assert.ok(mangledProblems("x: ${{ a }} and b }}").length > 0);
  assert.ok(mangledProblems("x: {{ github.ref }}").length > 0);
  assert.deepEqual(mangledProblems("x: ${{ github.ref }}"), []);
  assert.deepEqual(mangledProblems("x: ${{ a &&\n  b }}"), []);
  assert.deepEqual(mangledProblems("run: docker ps --format '{{.Names}}'"), []);
  assert.deepEqual(mangledProblems(`run: echo '{"s":{}}'`), []);
});

test("no workflow or action holds a mangled expression", () => {
  const found = [];
  for (const file of targetFiles()) {
    for (const { line, problem } of mangledProblems(readFileSync(file, "utf8"))) {
      found.push(`${relative(repoRoot, file)}:${line} ${problem}`);
    }
  }
  assert.deepEqual(
    found,
    [],
    `Mangled workflow expression. How to fix: ${FIX}, then restore the '\${{ ... }}' text.\n${found.join("\n")}`
  );
});
