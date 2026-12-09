import type { MetadataRoute } from "next";
import { env } from "@/env";
import { getPosts } from "@/lib/content";
import { sitemapEntries } from "@/lib/releases";

// Written once at build time (static export).
export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapEntries(env.COMMIT_SITE_URL, getPosts());
}
