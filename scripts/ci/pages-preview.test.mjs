import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  buildPlan,
  COMMENT_MARKER,
  commentBody,
  PREVIEW_APPS,
  previewUrl,
  routeOf,
} from "./pages-preview/plan.mjs";

const NOT_PUBLISHED = /not published \(deploy: failure\)/u;
const FORK = /fork/u;
const SKIPPED_NOTE = /Not previewed: docs/u;
const WORKFLOW = readFileSync(
  new URL("../../.github/workflows/pages-preview.yml", import.meta.url),
  "utf8"
);
const TOKEN_LINE = /secrets\.CLOUDFLARE_API_TOKEN/gu;

test("routeOf maps barrels pages and commit pages", () => {
  assert.equal(routeOf("barrels", "index.html"), "/");
  assert.equal(routeOf("barrels", "services/index.html"), "/services/");
  assert.equal(routeOf("barrels", "style.css"), null);
  assert.equal(routeOf("barrels", "partials/header.html"), null);
  assert.equal(routeOf("commit", "src/app/page.tsx"), "/");
  assert.equal(routeOf("commit", "content/posts/v1-0-0.mdx"), null);
});

test("buildPlan previews only listed static apps and names the rest", () => {
  const plan = buildPlan(
    [
      "apps/web/barrels/services/index.html",
      "apps/web/commit/content/posts/v1-0-0.mdx",
      "apps/web/docs/src/app/page.tsx",
      "apps/web/gms/src/app/page.tsx",
      "apps/api/fastapi/src/main.py",
    ],
    42
  );
  assert.deepEqual(
    plan.apps.map((a) => [a.app, a.project, a.branch, a.routes]),
    [
      ["barrels", "barrels", "pr-42", ["/", "/services/"]],
      ["commit", "commit", "pr-42", ["/"]],
    ]
  );
  assert.deepEqual(
    plan.notYet.map((n) => n.app),
    ["docs"]
  );
});

test("buildPlan is empty when no static app changed", () => {
  assert.deepEqual(buildPlan(["apps/web/gms/src/app/page.tsx"], 1), {
    apps: [],
    notYet: [],
  });
});

test("preview branches are never main", () => {
  assert.equal(
    previewUrl("barrels", 7),
    "https://pr-7.barrels.pages.dev"
  );
  for (const a of buildPlan(["apps/web/barrels/index.html"], 7).apps)
    assert.notEqual(a.branch, "main");
});

test("commentBody covers deploy success, failure, fork and empty", () => {
  const plan = buildPlan(
    ["apps/web/barrels/index.html", "apps/web/docs/src/app/page.tsx"],
    5
  );
  const ok = commentBody({
    plan,
    outcomes: { deploy: "success", smoke: "success" },
    runUrl: "https://example.test/run",
  });
  assert.ok(ok.startsWith(COMMENT_MARKER));
  assert.ok(ok.includes("https://pr-5.barrels.pages.dev | passed"));
  assert.match(ok, SKIPPED_NOTE);
  assert.match(
    commentBody({ plan, outcomes: { deploy: "failure", smoke: "skipped" } }),
    NOT_PUBLISHED
  );
  assert.match(commentBody({ plan, outcomes: {}, fork: true }), FORK);
  assert.ok(
    commentBody({ plan: { apps: [], notYet: [] }, outcomes: {} }).includes(
      "No previewable static app"
    )
  );
});

test("every previewable app has a build command and an output folder", () => {
  for (const app of Object.values(PREVIEW_APPS)) {
    assert.ok(app.command.length > 0);
    assert.ok(app.dir.startsWith("apps/web/"));
  }
});

test("the workflow keeps the token in one step, off forks, with pinned actions", () => {
  assert.equal((WORKFLOW.match(TOKEN_LINE) ?? []).length, 1);
  assert.ok(WORKFLOW.includes("pull_request:"));
  assert.ok(!WORKFLOW.includes("pull_request_target"));
  assert.ok(WORKFLOW.includes("head.repo.full_name == github.repository"));
  for (const line of WORKFLOW.split("\n").filter((l) => l.includes("uses:")))
    if (!line.includes("./"))
      assert.match(line, /@[0-9a-f]{40} # v/u, `unpinned: ${line}`);
});
