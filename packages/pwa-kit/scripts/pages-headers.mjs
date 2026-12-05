#!/usr/bin/env node
// Finishes a static export for Cloudflare Pages. Run from the app folder,
// after the build: `next build && pwa-kit-pages-headers`.
//
// `public/_headers` names the production API origin in `connect-src`, and the
// build copies it into `out/`. A staging build must call the staging API
// instead, without the committed file ever allowing it. So this step rewrites
// that one origin in `out/_headers` from the build's NEXT_PUBLIC_API_URL, and
// nothing else. A production build is byte-identical to the committed file.
//
// On Cloudflare Pages (CF_PAGES=1) it also refuses a build that would go live
// broken or pointed at the wrong environment:
//   - no usable NEXT_PUBLIC_API_URL: the app would open "not connected";
//   - the production branch (`main`) with any API but the one in
//     `public/_headers`;
//   - any other branch with the production API.
// Local builds are never refused. No value here is a secret: the API origin is
// written into the browser bundle by the build anyway.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

// On Node before 24.2 `import.meta.main` is undefined and the step at the end
// of this file would be skipped without a word. Fail loudly instead.
if (typeof import.meta.main !== "boolean") {
  throw new Error(
    `Requires Node.js 24.2 or later; found ${process.version}. Pages builds set NODE_VERSION=24.`
  );
}

/** The branch every Pages production project builds. */
export const PRODUCTION_BRANCH = "main";

const CONNECT_SRC = /(connect-src 'self') (https:\/\/[^\s;]+)/u;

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
  const origin = httpsOriginOf(apiUrl);
  if (origin === null) {
    return "NEXT_PUBLIC_API_URL must be the https origin of the API. Set it in the Pages project's variables; without it the app opens as not connected.";
  }
  if (branch === PRODUCTION_BRANCH && origin !== productionOrigin) {
    return `The production branch (${PRODUCTION_BRANCH}) must build against ${productionOrigin}, not ${origin}.`;
  }
  if (branch !== PRODUCTION_BRANCH && origin === productionOrigin) {
    return `Branch ${branch || "(unknown)"} must not build against the production API ${productionOrigin}. Only ${PRODUCTION_BRANCH} may.`;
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
  const headers = headersForApi(
    readFileSync(built, "utf8"),
    env.NEXT_PUBLIC_API_URL
  );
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
