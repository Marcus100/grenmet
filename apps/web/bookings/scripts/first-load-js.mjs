// First-page JavaScript budget for the bookings app (#2745).
//
// Reads what `next build` wrote (`.next/diagnostics/route-bundle-stats.json`,
// Next's own list of the files a route's first page loads), gzips each file
// and fails when a route is over the budget recorded in
// `first-load-js-budget.json`, or when a first-page file contains a marker
// that must only appear in a lazily loaded file (the Sentry SDK).
//
//   node scripts/first-load-js.mjs            check every budgeted route
//   node scripts/first-load-js.mjs --report   also list each file's size
//
// Run it from `apps/web/bookings` after a production build. The bookings Dockerfile
// runs it after the build, so the image build fails on a regression.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const STATS_PATH = join(".next", "diagnostics", "route-bundle-stats.json");
const BUDGET_PATH = "first-load-js-budget.json";
const KB = 1024;

/** Compressed size the way a server sends it: gzip at the highest level. */
export function gzipBytes(content) {
  return gzipSync(content, { level: 9 }).length;
}

/**
 * Measure one route. `stats` is the parsed route-bundle-stats.json and
 * `readChunk` returns the content of a path listed there.
 */
export function measureRoute(stats, route, readChunk) {
  const entry = stats.find((candidate) => candidate.route === route);
  if (!entry) return null;
  const files = entry.firstLoadChunkPaths.map((path) => {
    const content = readChunk(path);
    return {
      content,
      gzip: gzipBytes(content),
      path,
      raw: Buffer.byteLength(content),
    };
  });
  return {
    files,
    gzip: files.reduce((sum, file) => sum + file.gzip, 0),
    raw: files.reduce((sum, file) => sum + file.raw, 0),
    route,
  };
}

/**
 * Compare the build with the budget. Returns one failure message per broken
 * rule; an empty list means the build is within budget.
 */
export function checkBudget(stats, budget, readChunk) {
  const failures = [];
  const measured = [];
  for (const [route, rule] of Object.entries(budget.routes)) {
    const result = measureRoute(stats, route, readChunk);
    if (!result) {
      failures.push(
        `${route}: not in the build's route list, so its budget cannot be checked`
      );
      continue;
    }
    measured.push(result);
    if (result.gzip > rule.maxGzipBytes) {
      failures.push(
        `${route}: first-page JavaScript is ${result.gzip} bytes gzipped, over the budget of ${rule.maxGzipBytes} by ${result.gzip - rule.maxGzipBytes}`
      );
    }
    for (const { marker, reason } of rule.mustNotContain ?? []) {
      for (const file of result.files) {
        if (file.content.includes(marker)) {
          failures.push(
            `${route}: ${file.path} contains "${marker}" (${reason})`
          );
        }
      }
    }
  }
  return { failures, measured };
}

function formatKb(bytes) {
  return `${(bytes / KB).toFixed(1)} KB`;
}

function main(argv) {
  const report = argv.includes("--report");
  if (!existsSync(join(APP_DIR, STATS_PATH))) {
    console.error(
      `first-load-js: ${STATS_PATH} not found. Either there is no production build yet (pnpm exec turbo run build --filter=@barrelsgd/web-bookings), or this Next.js version no longer writes .next/diagnostics/route-bundle-stats.json or has moved it: after a Next upgrade, update STATS_PATH in apps/web/bookings/scripts/first-load-js.mjs.`
    );
    return 2;
  }
  const stats = JSON.parse(readFileSync(join(APP_DIR, STATS_PATH), "utf8"));
  const budget = JSON.parse(readFileSync(join(APP_DIR, BUDGET_PATH), "utf8"));
  const { failures, measured } = checkBudget(stats, budget, (path) =>
    readFileSync(join(APP_DIR, path), "utf8")
  );
  for (const result of measured) {
    const limit = budget.routes[result.route].maxGzipBytes;
    console.log(
      `first-load-js: ${result.route} ${result.files.length} files, ${result.gzip} bytes gzipped (${formatKb(result.gzip)}), budget ${limit} (${formatKb(limit)})`
    );
    if (report) {
      for (const file of [...result.files].sort((a, b) => b.gzip - a.gzip)) {
        console.log(
          `  ${String(file.gzip).padStart(8)} gzip ${String(file.raw).padStart(8)} raw  ${file.path}`
        );
      }
    }
  }
  for (const failure of failures) console.error(`first-load-js: ${failure}`);
  if (failures.length > 0) {
    console.error(
      `first-load-js: failed. Load the new code lazily, or raise the budget in apps/web/bookings/${BUDGET_PATH} and say why in the pull request.`
    );
    return 1;
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = main(process.argv.slice(2));
}
