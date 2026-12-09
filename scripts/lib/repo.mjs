// The one place scripts learn the repository name ("owner/name").
//
// Order: GRENMET_REPO (env), then the `origin` remote of the current
// checkout, then DEFAULT_REPO. The result must be one of ALLOWED_REPOS
// (compared case-insensitively, returned in canonical case); anything else
// falls back to DEFAULT_REPO with a one-line warning on stderr, so a fork or
// a typo never makes a script act on another repository.
// Changing the remote (the move into the barrels-grenada organisation, inside the Barrels Enterprise account) changes
// every script without an edit. Computed once per process.
import { execFileSync } from "node:child_process";

export const DEFAULT_REPO = "barrels-grenada/grenmet";
export const ALLOWED_REPOS = Object.freeze([
  "Marcus100/grenmet",
  "barrels-grenada/grenmet",
]);

const PART = "[A-Za-z0-9_][A-Za-z0-9_.-]*";
const SLUG = new RegExp(`^(${PART})/(${PART})$`, "u");
const REMOTE_FORMS = [
  new RegExp(`^https://github\\.com/(${PART}/${PART})/?$`, "u"),
  new RegExp(`^ssh://git@github\\.com/(${PART}/${PART})/?$`, "u"),
  new RegExp(`^git@github\\.com:(${PART}/${PART})/?$`, "u"),
];

/** Return a syntactically valid "owner/name" or null. */
export function validSlug(value) {
  if (typeof value !== "string") return null;
  const slug = value.trim();
  const match = SLUG.exec(slug);
  if (!match || slug.includes("..")) return null;
  return slug;
}

/** The canonical-case allowlist entry for a slug, or null. */
export function canonicalRepo(value) {
  const slug = validSlug(value);
  if (slug === null) return null;
  return (
    ALLOWED_REPOS.find((repo) => repo.toLowerCase() === slug.toLowerCase()) ??
    null
  );
}

export const isAllowedRepo = (value) => canonicalRepo(value) !== null;

/** Parse a github.com remote URL into "owner/name" (one `.git` stripped) or null. */
export function parseRemoteUrl(url) {
  if (typeof url !== "string") return null;
  const text = url.trim();
  for (const form of REMOTE_FORMS) {
    const match = form.exec(text);
    if (match) {
      const path = match[1].replace(/\.git$/u, "");
      return validSlug(path);
    }
  }
  return null;
}

function originUrl() {
  try {
    return execFileSync("git", ["remote", "get-url", "origin"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
}

/** Resolve the slug. `env`, `readOrigin` and `warn` are injectable for tests. */
export function resolveRepo({
  env = process.env,
  readOrigin = originUrl,
  warn = (line) => process.stderr.write(`${line}\n`),
} = {}) {
  const fromEnv = typeof env.GRENMET_REPO === "string" ? env.GRENMET_REPO.trim() : "";
  if (fromEnv !== "") {
    const repo = canonicalRepo(fromEnv);
    if (repo) return repo;
    warn(`repo: ignoring GRENMET_REPO=${JSON.stringify(fromEnv)} (not an allowed repository); using ${DEFAULT_REPO}`);
    return DEFAULT_REPO;
  }
  const url = readOrigin().trim();
  if (url === "") return DEFAULT_REPO;
  const repo = canonicalRepo(parseRemoteUrl(url));
  if (repo) return repo;
  warn(`repo: origin remote is not an allowed repository; using ${DEFAULT_REPO}`);
  return DEFAULT_REPO;
}

export const GRENMET_REPO = resolveRepo();
export const GRENMET_OWNER = GRENMET_REPO.split("/")[0];
