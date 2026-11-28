import { absoluteUrl } from "@barrelsgd/ui/lib/seo";

/** Public pages that exist whatever businesses are listed. */
export const STATIC_PUBLIC_PATHS = ["/"] as const;

/** Staff area, sign-in, personal booking pages and machine endpoints: never indexed. */
export const PRIVATE_DISALLOW = [
  "/api/",
  "/auth/",
  "/runtime-env.js",
  "/signin",
  "/studio",
  "/*/booking/",
] as const;

/** A booking-page slug as the API accepts it (`Slug` in `src/bookings/schemas.py`). */
const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])$/u;

/** The public booking page of each listed business; anything that is not a plain slug is dropped. */
export function businessPaths(slugs: readonly string[]): string[] {
  return [...new Set(slugs)]
    .filter((slug) => SLUG.test(slug))
    .map((slug) => `/${slug}`);
}

/**
 * The home page, then the booking page of every business that opted in to the
 * public list (`GET /bookings/public/businesses`). Pass no slugs when the list
 * cannot be read; the sitemap then still lists the home page.
 */
export function buildSitemap(
  siteUrl: string,
  slugs: readonly string[] = []
): { url: string }[] {
  return [...STATIC_PUBLIC_PATHS, ...businessPaths(slugs)].map((path) => ({
    url: absoluteUrl(siteUrl, path),
  }));
}
