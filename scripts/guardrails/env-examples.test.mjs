// The example env files list exactly the variables the code reads (issue
// #2370). The rules are pinned on a small fixture; the last test runs them on
// the real repository, so CI fails when a name is added, removed or renamed in
// code without its example file.

import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  checkEnvExamples,
  describeProblems,
  exampleNames,
} from "../docs/check-env-examples.mjs";
import { REPO_ROOT } from "../docs/env-reference.mjs";

const CREATE_LINE = /create it with/u;
const ADD_LINES = /add these lines[^\n]*\n {2}SHOP_SECRET=/u;

const ENV_TS = [
  'import { createEnv } from "@t3-oss/env-nextjs";',
  'import { z } from "zod";',
  "export const env = createEnv({",
  "  server: {",
  "    AUTH_API_URL: z.string().url(),",
  "    SHOP_SECRET: z.string(),",
  "    NODE_ENV: z.string().optional(),",
  "  },",
  "  client: { NEXT_PUBLIC_SHOP_NAME: z.string().optional() },",
  "  experimental__runtimeEnv: {},",
  "});",
  "",
].join("\n");

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "env-examples-"));
  const all = {
    "apps/api/fastapi/src/config.py": "",
    "scripts/production/render-env.py":
      'REQUIRED_SECRETS = ["SECRET_KEY", "PAYLOAD_SECRET"]\n',
    "apps/web/shop/src/env.ts": ENV_TS,
    ...files,
  };
  for (const [path, content] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const COMPOSE_IMAGE = ["image: $", "{REGISTRY}/app", ""].join("");
const GOOD_APP = "AUTH_API_URL=\n# SHOP_SECRET=\n";
const GOOD_DEPLOY = "SECRET_KEY=\nPAYLOAD_SECRET=\n";

test("exampleNames reads assigned and commented-out names, not values", () => {
  const names = exampleNames(
    "A_ONE=x\n# B_TWO=\n  C_THREE=1\nnot a name\nd=4\n"
  );
  assert.deepEqual([...names].sort(), ["A_ONE", "B_TWO", "C_THREE"]);
});

test("complete examples pass", () => {
  const root = fixture({
    "apps/web/shop/.env.local.example": GOOD_APP,
    "infra/docker/.env.prod.example": GOOD_DEPLOY,
    "infra/docker/.env.staging.example": GOOD_DEPLOY,
  });
  assert.deepEqual(checkEnvExamples(root), []);
});

test("a name the code reads but the example lacks is missing", () => {
  const root = fixture({
    "apps/web/shop/.env.local.example": "AUTH_API_URL=\n",
    "infra/docker/.env.prod.example": "SECRET_KEY=\n",
    "infra/docker/.env.staging.example": GOOD_DEPLOY,
  });
  const problems = checkEnvExamples(root);
  assert.deepEqual(problems, [
    {
      file: "apps/web/shop/.env.local.example",
      kind: "missing",
      names: ["SHOP_SECRET"],
    },
    {
      file: "infra/docker/.env.prod.example",
      kind: "missing",
      names: ["PAYLOAD_SECRET"],
    },
  ]);
  assert.match(describeProblems(problems), ADD_LINES);
});

test("a name no code reads is stale", () => {
  const root = fixture({
    "apps/web/shop/.env.local.example": `${GOOD_APP}OLD_TOKEN=\n`,
    "infra/docker/.env.prod.example": `${GOOD_DEPLOY}RETIRED_NAME=\n`,
    "infra/docker/.env.staging.example": GOOD_DEPLOY,
  });
  assert.deepEqual(checkEnvExamples(root), [
    {
      file: "apps/web/shop/.env.local.example",
      kind: "stale",
      names: ["OLD_TOKEN"],
    },
    {
      file: "infra/docker/.env.prod.example",
      kind: "stale",
      names: ["RETIRED_NAME"],
    },
  ]);
});

test("build switches and browser values stay optional; compose and direct reads are not stale", () => {
  const root = fixture({
    "apps/web/shop/.env.local.example": `${GOOD_APP}SENTRY_DIRECT=\nREGISTRY=\n`,
    "apps/web/shop/src/sentry.ts":
      "export const dsn = process.env.SENTRY_DIRECT;\n",
    "infra/docker/docker-compose.yml": COMPOSE_IMAGE,
    "infra/docker/.env.prod.example": GOOD_DEPLOY,
    "infra/docker/.env.staging.example": GOOD_DEPLOY,
  });
  assert.deepEqual(checkEnvExamples(root), []);
});

test("an app without an example file is reported with every required line", () => {
  const root = fixture({
    "infra/docker/.env.prod.example": GOOD_DEPLOY,
    "infra/docker/.env.staging.example": GOOD_DEPLOY,
  });
  const problems = checkEnvExamples(root);
  assert.deepEqual(problems, [
    {
      file: "apps/web/shop/.env.local.example",
      kind: "missing-file",
      names: ["AUTH_API_URL", "SHOP_SECRET"],
    },
  ]);
  assert.match(describeProblems(problems), CREATE_LINE);
});

test("the repository's example env files match the code (#2370)", () => {
  const problems = checkEnvExamples(REPO_ROOT);
  assert.deepEqual(
    problems,
    [],
    `Example env files are out of date. Edit the *.example files:\n${describeProblems(problems)}`
  );
});

const BLANK_LINE = /^([A-Z][A-Z0-9_]*)=[ \t]*(?:#.*)?$/gmu;
const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//gu;
const LINE_COMMENT = /^[ \t]*\/\/.*$/gmu;
// Names whose schema rejects an empty string: copying the file would set them to
// "" and createEnv would throw at module load. Known gap: this is a name list,
// so a blank enum, boolean or z.coerce.number variable with another name is not
// flagged; add its name here when an app gains one.
const NEEDS_VALUE = /(?:_URL|_URI|_HOPS|_CUTOVER)$/u;

// createEnv with emptyStringAsUndefined turns a blank into "unset", so it is safe.
function treatsBlankAsUnset(appDirectory) {
  return ["env.ts", "src/env.ts", "src/lib/env.ts"].some((path) => {
    try {
      const source = readFileSync(join(appDirectory, path), "utf8")
        .replace(BLOCK_COMMENT, "")
        .replace(LINE_COMMENT, "");
      return source.includes("emptyStringAsUndefined: true");
    } catch {
      return false;
    }
  });
}

test("no example env file leaves a URL or number variable blank (#2370)", () => {
  const blanks = [];
  for (const group of ["apps/web", "apps/pwa"]) {
    for (const app of readdirSync(join(REPO_ROOT, group))) {
      const file = join(REPO_ROOT, group, app, ".env.local.example");
      let text;
      try {
        text = readFileSync(file, "utf8");
      } catch {
        continue;
      }
      if (treatsBlankAsUnset(join(REPO_ROOT, group, app))) continue;
      for (const match of text.matchAll(BLANK_LINE)) {
        if (NEEDS_VALUE.test(match[1]))
          blanks.push(`${group}/${app}: ${match[1]}`);
      }
    }
  }
  assert.deepEqual(
    blanks,
    [],
    "Give each a value or comment it out (# NAME=value)"
  );
});

test("commented names count as listed", () => {
  assert.ok(exampleNames("# NAME_ONE=value\n#NAME_TWO=\n").has("NAME_ONE"));
  assert.ok(exampleNames("#NAME_TWO=\n").has("NAME_TWO"));
});
