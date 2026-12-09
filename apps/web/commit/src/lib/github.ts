// The one place that names the GitHub repository. When it moves to
// `barrels-grenada/grenmet`, change this constant (GitHub redirects old links).
// Imported by `content-collections.ts`, so keep it free of `@/` aliases.

export const GITHUB_REPOSITORY = "barrels-grenada/grenmet";

export function pullRequestUrl(number: number | string): string {
  return `https://github.com/${GITHUB_REPOSITORY}/pull/${number}`;
}

/** The GitHub release page for `x.y.z` (tag `vx.y.z`). */
export function releaseUrl(release: string): string {
  return `https://github.com/${GITHUB_REPOSITORY}/releases/tag/v${release}`;
}

/** All releases on GitHub. */
export const RELEASES_URL = `https://github.com/${GITHUB_REPOSITORY}/releases`;
