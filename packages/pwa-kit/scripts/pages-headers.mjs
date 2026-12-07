#!/usr/bin/env node
// Finishes a static export for Cloudflare Pages. Run from the app folder,
// after the build: `next build && pwa-kit-pages-headers`.
//
// `public/_headers` names the production API origin in `connect-src`, and the
// build copies it into `out/`. A staging build must call the staging API
// instead, without the committed file ever allowing it. So this step rewrites
// that one origin in `out/_headers` from the build's NEXT_PUBLIC_API_URL, and
// nothing else. It also replaces `'unsafe-inline'` in `script-src` with the
// SHA-256 hash of every inline script in the export's HTML pages (the static
// export's bootstrap scripts), so the session token in `sessionStorage` is not
// exposed to injected scripts. The committed file never allows inline scripts.
//
// On Cloudflare Pages (CF_PAGES=1) it also refuses a build that would go live
// broken or pointed at the wrong environment. Only two builds pass, and the
// value must match character for character (no wildcard, trailing dot, path
// or other host):
//   - branch `main` with the production API;
//   - branch `staging` with the staging API.
// Any other branch, and a missing value, is refused. Local builds are never
// refused. No value here is a secret: the API origin is
// written into the browser bundle by the build anyway.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

// On Node before 24.2 `import.meta.main` is undefined and the step at the end
// of this file would be skipped without a word. Fail loudly instead.
if (typeof import.meta.main !== "boolean") {
  throw new Error(
    `Requires Node.js 24.2 or later; found ${process.version}. Pages builds set NODE_VERSION=24.`
  );
}

/** The branch every Pages production project builds. */
export const PRODUCTION_BRANCH = "main";

/** The one API origin each Pages branch may build against. */
export const PAGES_API_ORIGINS = Object.freeze({
  main: "https://api.barrels.gd",
  staging: "https://api.staging.barrels.gd",
});

const CONNECT_SRC = /(connect-src 'self') (https:\/\/[^\s;]+)/u;

// The end tag matches as the browser ends a script: `</script` then anything up to `>`.
const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/giu;
const SRC_ATTRIBUTE = /\ssrc\s*=/iu;
const TYPE_ATTRIBUTE = /\stype\s*=\s*["']?([^"'\s>]*)/iu;
// Only the policy line: a comment may mention script-src too.
const SCRIPT_SRC = /(Content-Security-Policy:[^\n]*?\bscript-src)([^;\n]*)/u;
const UNSAFE_INLINE = /\s+'unsafe-inline'/gu;
const EXECUTED_TYPES = new Set([
  "",
  "module",
  "text/javascript",
  "application/javascript",
]);

/** The `'sha256-...'` source for one inline script's exact text. */
export function scriptHash(text) {
  return `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;
}

/**
 * Hash sources for every inline script that the browser would run in `html`.
 * Scripts with a `src`, and data blocks (`application/json`), are not governed
 * by the hashes and are skipped.
 */
export function inlineScriptHashes(html) {
  const hashes = new Set();
  for (const [, attributes, text] of html.matchAll(INLINE_SCRIPT)) {
    if (SRC_ATTRIBUTE.test(attributes)) {
      continue;
    }
    const type = (attributes.match(TYPE_ATTRIBUTE)?.[1] ?? "").toLowerCase();
    if (EXECUTED_TYPES.has(type) && text.length > 0) {
      hashes.add(scriptHash(text));
    }
  }
  return hashes;
}

/** Every `.html` file under `dir`, as paths. */
function htmlFilesIn(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...htmlFilesIn(path));
    } else if (entry.name.endsWith(".html")) {
      files.push(path);
    }
  }
  return files;
}

/** Sorted hash sources of the inline scripts of every page in `outDir`. */
export function exportScriptHashes(outDir) {
  const hashes = new Set();
  for (const file of htmlFilesIn(outDir)) {
    for (const hash of inlineScriptHashes(readFileSync(file, "utf8"))) {
      hashes.add(hash);
    }
  }
  return [...hashes].sort();
}

/**
 * Drops `'unsafe-inline'` from `script-src` and adds the given hash sources.
 * Throws when there is no `script-src` to change. `style-src` is not touched.
 */
export function headersWithScriptHashes(headers, hashes) {
  if (!SCRIPT_SRC.test(headers)) {
    throw new Error("_headers has no script-src directive");
  }
  return headers.replace(SCRIPT_SRC, (_, name, sources) => {
    const kept = sources.replace(UNSAFE_INLINE, "");
    return `${name}${kept}${hashes.map((hash) => ` ${hash}`).join("")}`;
  });
}

/**
 * Cloudflare Pages ignores a `_headers` line longer than this, so a policy
 * line past it would silently drop (each script hash adds about 72 characters).
 */
export const PAGES_HEADER_LINE_LIMIT = 2000;

/**
 * Why `headers` would not survive Cloudflare Pages, or null when every line
 * fits. Names the first line over the limit (1-based) and its header.
 */
export function headerLineProblem(headers) {
  const lines = headers.split("\n");
  for (const [index, line] of lines.entries()) {
    if (line.length > PAGES_HEADER_LINE_LIMIT) {
      const name = line.split(":", 1)[0].trim();
      return `Cloudflare Pages ignores a _headers line over ${PAGES_HEADER_LINE_LIMIT} characters: line ${index + 1} (${name}) is ${line.length} characters. Fewer inline scripts, or move them to files.`;
    }
  }
  return null;
}

/**
 * The https origin of `value`, or null when it is unset, not a URL, or not
 * https. Plain http (a local API) is never written into a deployed policy.
 */
export function httpsOriginOf(value) {
  const raw = value?.trim();
  if (!raw) {
    return null;
  }
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

/** The API origin a `_headers` file allows in `connect-src`, or null. */
export function apiOriginIn(headers) {
  return headers.match(CONNECT_SRC)?.[2] ?? null;
}

/**
 * Swaps the API origin in `connect-src` for the build's own. An unset or
 * unsafe value leaves the text as it is. Throws when there is no origin to
 * replace, so a changed template cannot ship the wrong policy unnoticed.
 */
export function headersForApi(headers, apiUrl) {
  const origin = httpsOriginOf(apiUrl);
  if (origin === null) {
    return headers;
  }
  if (!CONNECT_SRC.test(headers)) {
    throw new Error("_headers has no connect-src API origin to replace");
  }
  return headers.replace(CONNECT_SRC, `$1 ${origin}`);
}

/**
 * Why this build must not be deployed, or null when it may. `productionOrigin`
 * is the API origin in the committed `public/_headers`.
 */
export function pagesBuildProblem({
  apiUrl,
  branch,
  onPages,
  productionOrigin,
}) {
  if (!onPages) {
    return null;
  }
  const branches = Object.keys(PAGES_API_ORIGINS);
  if (!(typeof branch === "string" && branches.includes(branch))) {
    return `Branch ${branch || "(unknown)"} is not built on Pages. Only ${branches.join(" and ")} are.`;
  }
  const expected = PAGES_API_ORIGINS[branch];
  if (PAGES_API_ORIGINS[PRODUCTION_BRANCH] !== productionOrigin) {
    return `public/_headers allows ${productionOrigin}, but the production API is ${PAGES_API_ORIGINS[PRODUCTION_BRANCH]}.`;
  }
  const value = apiUrl?.trim();
  if (!value) {
    return `NEXT_PUBLIC_API_URL is not set. Branch ${branch} must build against ${expected}; without it the app opens as not connected.`;
  }
  // Exact text, never a parsed or normalised form: a wildcard host, a trailing
  // dot or a stray character must not reach the policy.
  if (value !== expected) {
    return `Branch ${branch} must build against exactly ${expected}. NEXT_PUBLIC_API_URL is ${JSON.stringify(value)}.`;
  }
  return null;
}

/** Rewrites `out/_headers` of the app in `appDir`. Returns the origin now allowed. */
export function finishExport(appDir, env) {
  const template = resolve(appDir, "public/_headers");
  const built = resolve(appDir, "out/_headers");
  for (const file of [template, built, resolve(appDir, "out/index.html")]) {
    if (!existsSync(file)) {
      throw new Error(`${file} is missing; run the build first`);
    }
  }
  const productionOrigin = apiOriginIn(readFileSync(template, "utf8"));
  if (productionOrigin === null) {
    throw new Error("public/_headers has no connect-src API origin");
  }
  const problem = pagesBuildProblem({
    apiUrl: env.NEXT_PUBLIC_API_URL,
    branch: env.CF_PAGES_BRANCH,
    onPages: env.CF_PAGES === "1",
    productionOrigin,
  });
  if (problem !== null) {
    throw new Error(problem);
  }
  const headers = headersWithScriptHashes(
    headersForApi(readFileSync(built, "utf8"), env.NEXT_PUBLIC_API_URL),
    exportScriptHashes(resolve(appDir, "out"))
  );
  const tooLong = headerLineProblem(headers);
  if (tooLong !== null) {
    throw new Error(tooLong);
  }
  writeFileSync(built, headers);
  return apiOriginIn(headers);
}

if (import.meta.main) {
  try {
    const origin = finishExport(process.cwd(), process.env);
    console.log(`out/_headers allows the API at ${origin}`);
  } catch (error) {
    console.error(`pwa-kit-pages-headers: ${error.message}`);
    process.exit(1);
  }
}
