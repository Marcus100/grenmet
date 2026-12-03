#!/usr/bin/env node
// Checks that the committed example env files list exactly the variables the
// code reads (issue #2370): none missing, none stale. Values are never read or
// written; only `NAME=` lines are compared. Only `*.example` files are in scope.
//
//   node scripts/docs/check-env-examples.mjs   exit 1 and print the lines to add
//
// Rules:
// - Each app under apps/web and apps/pwa with an env module has a
//   `.env.local.example` that lists every variable its env module reads, except
//   the build and runtime switches in BUILD_ONLY and browser (NEXT_PUBLIC_,
//   VITE_) values, which stay optional.
// - infra/docker/.env.prod.example and .env.staging.example list every name in
//   render-env.py's REQUIRED_SECRETS.
// - A name in any of those files must still be read: by an app env module, by a
//   direct process.env read in app or package source, by the API settings, in
//   REQUIRED_SECRETS, or by a compose file. Otherwise it is stale.
// A commented-out line (`# NAME=value`) counts as listed: use it for a variable
// that is optional or whose schema rejects an empty value, so copying the file
// never produces an invalid blank.
// Limit: the stale check is global, not per app. A name another app or the API
// still reads is not reported as stale in an example that does not list it as
// its own; the missing check is per app.
// Reads come from scripts/docs/env-reference.mjs, so the two never disagree.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectEnvironment, REPO_ROOT } from "./env-reference.mjs";

const NAME_LINE = /^[ \t]*#?[ \t]*([A-Z][A-Z0-9_]*)=/gmu;
const BROWSER_NAME = /^(?:NEXT_PUBLIC|VITE)_/u;
const SOURCE_FILE = /\.(?:ts|tsx|mjs|js)$/u;
const SKIPPED_DIRECTORY =
  /^(?:node_modules|\.next|\.turbo|dist|build|coverage)$/u;
const DIRECT_READ =
  /(?:process\.env|import\.meta\.env)(?:\.([A-Z][A-Z0-9_]*)|\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\])/gu;
const COMPOSE_REFERENCE = /\$\{?([A-Z][A-Z0-9_]*)/gu;

/** Set by the platform or the build, never by an example env file. */
export const BUILD_ONLY = new Set([
  "NODE_ENV",
  "SKIP_ENV_VALIDATION",
  "NEXT_PUBLIC_RELEASE",
]);
export const DEPLOY_EXAMPLES = [
  "infra/docker/.env.prod.example",
  "infra/docker/.env.staging.example",
];
const APP_GROUPS = ["apps/web", "apps/pwa"];

/** Names listed in an example file, commented-out lines included. */
export function exampleNames(text) {
  return new Set([...text.matchAll(NAME_LINE)].map((match) => match[1]));
}

function readNames(path) {
  return existsSync(path) ? exampleNames(readFileSync(path, "utf8")) : null;
}

function listSources(directory, found = []) {
  if (!existsSync(directory)) return found;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (SKIPPED_DIRECTORY.test(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) listSources(path, found);
    else if (SOURCE_FILE.test(entry.name)) found.push(path);
  }
  return found;
}

function subdirectories(parent) {
  if (!existsSync(parent)) return [];
  return readdirSync(parent, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(parent, entry.name));
}

function directReads(root) {
  const names = new Set();
  const directories = [...APP_GROUPS, "packages"].flatMap((group) =>
    subdirectories(join(root, group))
  );
  for (const directory of directories) {
    for (const file of listSources(directory)) {
      for (const match of readFileSync(file, "utf8").matchAll(DIRECT_READ)) {
        names.add(match[1] ?? match[2]);
      }
    }
  }
  return names;
}

function composeReferences(root) {
  const names = new Set();
  const directory = join(root, "infra/docker");
  if (!existsSync(directory)) return names;
  for (const file of readdirSync(directory)) {
    if (!file.endsWith(".yml")) continue;
    for (const match of readFileSync(join(directory, file), "utf8").matchAll(
      COMPOSE_REFERENCE
    )) {
      names.add(match[1]);
    }
  }
  return names;
}

function appChecks(env) {
  const byApp = new Map();
  for (const row of env.rows) {
    if (row.group === "api") continue;
    const key = `apps/${row.group}/${row.reader}`;
    if (!byApp.has(key)) byApp.set(key, new Set());
    byApp.get(key).add(row.name);
  }
  return [...byApp].map(([app, reads]) => ({
    file: `${app}/.env.local.example`,
    required: [...reads].filter(
      (name) => !(BUILD_ONLY.has(name) || BROWSER_NAME.test(name))
    ),
  }));
}

function checkFile(root, { file, required }, everyRead) {
  const listed = readNames(join(root, file));
  if (listed === null) {
    return required.length > 0
      ? [{ file, kind: "missing-file", names: required.sort() }]
      : [];
  }
  const problems = [];
  const missing = required.filter((name) => !listed.has(name)).sort();
  if (missing.length > 0)
    problems.push({ file, kind: "missing", names: missing });
  const stale = [...listed].filter((name) => !everyRead.has(name)).sort();
  if (stale.length > 0) problems.push({ file, kind: "stale", names: stale });
  return problems;
}

/**
 * Problems in the example files. Each is `{ file, kind, names }` where kind is
 * "missing-file", "missing" or "stale".
 */
export function checkEnvExamples(root = REPO_ROOT, environment = null) {
  const env = environment ?? collectEnvironment(root);
  const everyRead = new Set([
    ...env.rows.map((row) => row.name),
    ...env.deployRequired,
    ...directReads(root),
    ...composeReferences(root),
  ]);
  const checks = [
    ...appChecks(env),
    ...DEPLOY_EXAMPLES.map((file) => ({
      file,
      required: [...env.deployRequired],
    })),
  ].sort((a, b) => (a.file < b.file ? -1 : 1));
  return checks.flatMap((check) => checkFile(root, check, everyRead));
}

/** Human text for the problems, with the exact lines to add. */
export function describeProblems(problems) {
  const lines = [];
  for (const { file, kind, names } of problems) {
    if (kind === "stale") {
      lines.push(`${file}: remove names no code reads: ${names.join(", ")}`);
      continue;
    }
    const verb = kind === "missing-file" ? "create it with" : "add";
    lines.push(`${file}: ${verb} these lines (values stay empty):`);
    for (const name of names) lines.push(`  ${name}=`);
  }
  return lines.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = checkEnvExamples();
  if (problems.length > 0) {
    process.stderr.write(`${describeProblems(problems)}\n`);
    process.exit(1);
  }
  process.stdout.write(
    "Example env files match the variables the code reads.\n"
  );
}
