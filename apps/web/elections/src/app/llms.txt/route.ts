import { llmsTxtResponse } from "@barrelsgd/ui/lib/llms-txt";
import { COVERAGE } from "@/data/coverage";
import { eventSlug, eventTitle } from "@/data/events";
import { GUIDES } from "@/data/learning";
import { results } from "@/data/load";
import { CODES, EVENTS, slugify } from "@/data/model";
import { env } from "@/lib/env";
import { buildLlmsText } from "@/lib/llms-txt";

// Built from the same bundled data as the static pages and the sitemap.
export const dynamic = "force-static";

export function GET(): Response {
  return llmsTxtResponse(
    buildLlmsText(env.NEXT_PUBLIC_SITE_URL, {
      constituencies: CODES.map((code) => {
        const name = results.cons[code][0];
        return { slug: slugify(name), name };
      }),
      elections: EVENTS.map((event) => ({
        slug: eventSlug(event.id),
        title: eventTitle(event.id),
        date: event.date,
      })),
      guides: GUIDES,
      updates: COVERAGE,
    })
  );
}
