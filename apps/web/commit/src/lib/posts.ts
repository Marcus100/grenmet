// Pure helpers over the generated posts collection, kept free of the
// `content-collections` import so tests can feed them fixtures.

export interface PostSummary {
  readonly date: string;
  readonly draft: boolean;
  readonly release?: string;
  readonly slug: string;
  readonly summary: string;
  readonly title: string;
}

/**
 * Compares two `x.y.z` releases part by part as numbers, newest first, so
 * 1.13.0 comes before 1.12.0 and 1.10.0 before 1.9.0. A post with a release
 * comes before one without.
 */
function compareReleasesNewestFirst(a?: string, b?: string): number {
  if (a === b) {
    return 0;
  }
  if (a === undefined) {
    return 1;
  }
  if (b === undefined) {
    return -1;
  }
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (right[i] ?? 0) - (left[i] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

/**
 * Published posts, newest first: by date, then by release (newest release
 * first, posts without a release after those with one), then by slug.
 */
export function publishedPosts<T extends PostSummary>(
  posts: readonly T[]
): T[] {
  return posts
    .filter((post) => !post.draft)
    .toSorted(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        compareReleasesNewestFirst(a.release, b.release) ||
        a.slug.localeCompare(b.slug)
    );
}
