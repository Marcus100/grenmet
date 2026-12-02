import { allHurricanepages } from "content-collections";
import type { MetadataRoute } from "next";
import { env } from "@/lib/env";
import { buildSitemap } from "@/lib/sitemap";

// The site is a static export (output: "export"): this file is written to out/sitemap.xml at build time.
export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  return buildSitemap(
    env.NEXT_PUBLIC_SITE_URL,
    allHurricanepages.map((page) => page._meta.path)
  );
}
