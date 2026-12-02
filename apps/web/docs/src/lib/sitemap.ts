import { absoluteUrl } from "@barrelsgd/ui/lib/seo";

/** Every page is public: the export has no sign-in, API or runtime endpoints. */
export const PRIVATE_DISALLOW: readonly string[] = [];

/** The public URL path of a content page; `index` is the home page. */
export function pagePath(contentPath: string): string {
  const normalised = contentPath.replaceAll("\\", "/");
  return normalised === "index" ? "/" : `/${normalised}`;
}

/** One sitemap entry per content page, on the docs host. */
export function buildSitemap(
  siteUrl: string,
  contentPaths: readonly string[]
): { url: string }[] {
  return [...new Set(contentPaths.map(pagePath))].map((path) => ({
    url: absoluteUrl(siteUrl, path),
  }));
}
