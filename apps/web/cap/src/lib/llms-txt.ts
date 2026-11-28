// llms.txt (llmstxt.org) for the Grenada weather alerts hub: the fixed pages
// and every current and past alert the sitemap lists, with its headline.

import { llmsText } from "@barrelsgd/ui/lib/llms-txt";
import { absoluteUrl } from "@barrelsgd/ui/lib/seo";
import type { AlertView } from "@/lib/alerts";
import { SITEMAP_ALERT_LIMIT } from "@/lib/sitemap";

type ListedAlert = Pick<
  AlertView,
  "areas" | "headline" | "identifier" | "sent"
>;

function alertLinks(siteUrl: string, alerts: readonly ListedAlert[]) {
  return alerts.map((alert) => ({
    title: alert.headline,
    url: absoluteUrl(
      siteUrl,
      `/alerts/${encodeURIComponent(alert.identifier)}`
    ),
    description: [`Issued ${alert.sent}`, alert.areas.join(", ")]
      .filter(Boolean)
      .join(". "),
  }));
}

/**
 * The llms.txt body. A list is null when the feed could not be read; the file
 * then says so instead of claiming there is no alert in force.
 */
export function buildLlmsText(
  siteUrl: string,
  input: {
    readonly active: readonly ListedAlert[] | null;
    readonly past: readonly ListedAlert[] | null;
  }
): string {
  // Same rule as the sitemap: each identifier once, current alerts first, one
  // cap across both lists.
  const seen = new Set<string>();
  const capped = (alerts: readonly ListedAlert[] | null) =>
    (alerts ?? []).filter((alert) => {
      if (seen.has(alert.identifier) || seen.size >= SITEMAP_ALERT_LIMIT) {
        return false;
      }
      seen.add(alert.identifier);
      return true;
    });
  const active = capped(input.active);
  const past = capped(input.past);
  const unreadable =
    "The alert feed could not be read just now; check the home page before relying on this list.";
  return llmsText({
    name: "Grenada weather alerts",
    summary:
      "Official weather alerts for Grenada, Carriacou and Petite Martinique, issued by the Grenada Meteorological Service.",
    details:
      "Alerts are published in the Common Alerting Protocol (CAP). Machine-readable feeds (CAP, RSS, GeoJSON) are listed on the Feeds page. Issue times below are as published in each alert; Grenada is UTC-4 all year.",
    sections: [
      {
        heading: "Pages",
        links: [
          {
            title: "Alerts in force",
            url: absoluteUrl(siteUrl, "/"),
            description: "every alert in force now.",
          },
          { title: "Alert map", url: absoluteUrl(siteUrl, "/map") },
          { title: "Past alerts", url: absoluteUrl(siteUrl, "/history") },
          {
            title: "Feeds",
            url: absoluteUrl(siteUrl, "/feeds"),
            description: "CAP and RSS feeds for systems that relay alerts.",
          },
          { title: "About these alerts", url: absoluteUrl(siteUrl, "/about") },
        ],
      },
      {
        heading: "Alerts in force",
        links: alertLinks(siteUrl, active),
        empty:
          input.active === null
            ? unreadable
            : "No alert is in force right now.",
      },
      {
        heading: "Past alerts",
        links: alertLinks(siteUrl, past),
        empty: input.past === null ? unreadable : undefined,
      },
    ],
  });
}
