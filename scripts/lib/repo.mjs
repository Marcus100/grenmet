// The one place scripts learn the repository name ("owner/name").
//
// Order: GRENMET_REPO (when it is a valid owner/name), then the `origin`
// remote of the current checkout (https or ssh form), then DEFAULT_REPO.
// Changing the remote (the move into the barrelsgd organisation) therefore
// changes every script without an edit. Computed once per process.
import { execFileSync } from "node:child_process";

export const DEFAULT_REPO = "Marcus100/grenmet";

const SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const REMOTE_FORMS = [
  /^(?:https?|ssh|git):\/\/(?:[^/@\s]+@)?[^/:\s]+(?::\d+)?\/([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/u,
  /^(?:[^/@\s]+@)?[^/:\s]+:([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/u,
];

/** Return a valid "owner/name" or null. */
export function validSlug(value) {
  if (typeof value !== "string") return null;
  const slug = value.trim();
  if (!SLUG.test(slug) || slug.split("/").some((part) => part === "." || part === "..")) {
    return null;
  }
  return slug;
}

/** Parse a git remote URL (https, ssh://, scp-like) into "owner/name" or null. */
export function parseRemoteUrl(url) {
  if (typeof url !== "string") return null;
  const text = url.trim();
  for (const form of REMOTE_FORMS) {
    const match = form.exec(text);
    if (match) return validSlug(match[1]);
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

/** Resolve the slug. `env` and `readOrigin` are injectable for tests. */
export function resolveRepo({ env = process.env, readOrigin = originUrl } = {}) {
  return (
    validSlug(env.GRENMET_REPO) ?? parseRemoteUrl(readOrigin()) ?? DEFAULT_REPO
  );
}

export const GRENMET_REPO = resolveRepo();
export const GRENMET_OWNER = GRENMET_REPO.split("/")[0];
