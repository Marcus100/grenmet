// llms.txt (llmstxt.org) for the Grenada Meteorological Service site: one
// section per navigation section, listing only the pages the sitemap lists
// (built pages, no planned placeholders, no noindex pages).

import { llmsText } from "@barrelsgd/ui/lib/llms-txt";
import { enabledLocations, locationHref } from "@/lib/locations";
import { FOOTER_GROUP, NAV_SECTIONS, sectionLinks } from "@/lib/nav-sections";
import { SITE_DESCRIPTION } from "@/lib/site-metadata";
import { SITE_NAME } from "@/lib/site-name";
import { sitemapPaths } from "@/lib/sitemap-paths";

export function buildLlmsText(siteUrl: string): string {
  const listed = new Set(sitemapPaths());
  const url = (path: string) => new URL(path, siteUrl).href;
  const places = enabledLocations().filter((place) => !place.isDefault);
  return llmsText({
    name: SITE_NAME,
    summary: SITE_DESCRIPTION,
    details:
      "The Grenada Meteorological Service is the national weather service of Grenada, Carriacou and Petite Martinique. Forecasts, warnings and bulletins on this site are the official ones; times are Grenada time (UTC-4).",
    sections: [
      {
        heading: "Home",
        links: [
          {
            title: "Home",
            url: url("/"),
            description: SITE_DESCRIPTION,
          },
        ],
      },
      ...NAV_SECTIONS.map((section) => ({
        heading: section.label,
        links: [
          {
            title: section.label,
            url: url(section.href),
            description: section.blurb,
          },
          ...sectionLinks(section)
            .filter(
              (link) => link.href !== section.href && listed.has(link.href)
            )
            .map((link) => ({
              title: link.name,
              url: url(link.href),
              description: link.description,
            })),
        ].filter((link) => listed.has(new URL(link.url).pathname)),
      })),
      {
        heading: "Places",
        links: places.flatMap((place) => [
          { title: place.name, url: url(locationHref(place)) },
          {
            title: `${place.name} weather today`,
            url: url(locationHref(place, "/weather")),
          },
        ]),
      },
      {
        heading: "Optional",
        links: FOOTER_GROUP.links
          .filter((link) => listed.has(link.href))
          .map((link) => ({
            title: link.name,
            url: url(link.href),
            description: link.description,
          })),
      },
    ],
  });
}
