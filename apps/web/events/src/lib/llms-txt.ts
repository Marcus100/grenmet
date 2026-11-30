// llms.txt (llmstxt.org) for Barrels Events: the same public pages, upcoming
// events and groups the sitemap lists, with their titles and one-line facts.

import { llmsText } from "@barrelsgd/ui/lib/llms-txt";
import { absoluteUrl } from "@barrelsgd/ui/lib/seo";
import type { Group, PublicEvent } from "@/domain/types";
import { SITEMAP_EVENT_LIMIT, SITEMAP_GROUP_LIMIT } from "@/lib/sitemap";

const WHEN = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/Grenada",
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function eventFacts(event: PublicEvent): string {
  const when = Number.isNaN(Date.parse(event.startsAt))
    ? ""
    : WHEN.format(new Date(event.startsAt));
  return [when, event.venue, event.summary].filter(Boolean).join(". ");
}

/**
 * The llms.txt body. `events` and `groups` are null when the API could not be
 * read; the file then says so instead of claiming there are none.
 */
export function buildLlmsText(
  siteUrl: string,
  input: {
    readonly events: readonly PublicEvent[] | null;
    readonly groups: readonly Group[] | null;
  }
): string {
  const unreadable = "The list could not be read just now; see the page above.";
  return llmsText({
    name: "Barrels Events",
    summary:
      "Every event in Grenada, Carriacou and Petite Martinique: fetes, meetups, food, sport and culture, plus the groups and people behind them.",
    details: "Barrels Events is made by Barrels Grenada (https://barrels.gd/).",
    sections: [
      {
        heading: "Pages",
        links: [
          {
            title: "Home",
            url: absoluteUrl(siteUrl, "/"),
            description: "featured events and what's on this weekend.",
          },
          {
            title: "What's on",
            url: absoluteUrl(siteUrl, "/events"),
            description:
              "all upcoming events, with filters by date, category, parish and price.",
          },
          {
            title: "Groups",
            url: absoluteUrl(siteUrl, "/groups"),
            description: "clubs and recurring meetups.",
          },
          {
            title: "Spicemas",
            url: absoluteUrl(siteUrl, "/season/spicemas"),
            description: "Grenada's carnival season.",
          },
        ],
      },
      {
        heading: "Upcoming events",
        links: (input.events ?? [])
          .slice(0, SITEMAP_EVENT_LIMIT)
          .map((event) => ({
            title: event.title,
            url: absoluteUrl(siteUrl, `/events/${event.slug}`),
            description: eventFacts(event),
          })),
        empty:
          input.events === null
            ? unreadable
            : "No upcoming events are listed yet.",
      },
      {
        heading: "Groups",
        links: (input.groups ?? [])
          .slice(0, SITEMAP_GROUP_LIMIT)
          .map((group) => ({
            title: group.name,
            url: absoluteUrl(siteUrl, `/groups/${group.slug}`),
            description: group.tagline,
          })),
        empty: input.groups === null ? unreadable : "No groups are listed yet.",
      },
      {
        heading: "Optional",
        links: [{ title: "Privacy", url: absoluteUrl(siteUrl, "/privacy") }],
      },
    ],
  });
}
