// Checks a downloaded preview folder before it is uploaded to Cloudflare Pages.
// The folder comes from a pull request's build, so it is untrusted data: it must
// be plain static files. usage: node check-artifact.mjs <folder>
import { lstatSync, readdirSync } from "node:fs";
import path from "node:path";

// Files and folders that would make Pages run code or change its settings.
const FORBIDDEN_NAMES = new Set([
  "_worker.js",
  "_routes.json",
  "functions",
  "wrangler.toml",
  "wrangler.json",
  "wrangler.jsonc",
]);

export const MAX_FILES = 20_000;

// Returns a list of problems; empty means the folder may be deployed.
export function checkFolder(root) {
  const problems = [];
  let files = 0;
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      const relative = path.relative(root, full);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) {
        problems.push(`symlink: ${relative}`);
        continue;
      }
      if (FORBIDDEN_NAMES.has(name.toLowerCase())) {
        problems.push(`forbidden: ${relative}`);
        continue;
      }
      if (stat.isDirectory()) walk(full);
      else if (stat.isFile()) {
        files += 1;
        if (files > MAX_FILES) {
          problems.push("too many files");
          return;
        }
      } else problems.push(`not a regular file: ${relative}`);
    }
  };
  let top;
  try {
    top = lstatSync(root);
  } catch {
    return [`missing folder: ${root}`];
  }
  if (!top.isDirectory() || top.isSymbolicLink())
    return [`not a folder: ${root}`];
  walk(root);
  if (files === 0) problems.push("no files");
  return problems;
}

// The downloaded artifacts must be exactly the planned apps, nothing else.
export function unexpectedFolders(found, plannedApps) {
  const expected = new Set(plannedApps.map((a) => `pages-preview-${a}`));
  return found.filter((name) => !expected.has(name));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = checkFolder(process.argv[2]);
  if (problems.length > 0) {
    process.stderr.write(`${problems.join("\n")}\n`);
    process.exit(1);
  }
}
