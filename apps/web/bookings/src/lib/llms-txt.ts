// llms.txt (llmstxt.org) for Barrels Bookings: a plain Markdown map of the site
// for AI assistants and answer engines. Public facts only, from the same
// listing the home page shows; nothing here is typed by hand per business.

import type { BookingPublicBusiness } from "@barrelsgd/api-client";
import { absoluteUrl } from "@barrelsgd/ui/lib/seo";
import { businessPaths } from "@/lib/sitemap";

const WHITESPACE = /\s+/gu;
/** Characters that could start Markdown links, autolinks, code or emphasis. */
const MARKDOWN = /[[\]<>`\\*_]/gu;

/** One line of plain text: no line breaks and no Markdown syntax from business-typed fields. */
function plain(value: string | null | undefined): string {
  return (value ?? "").replace(WHITESPACE, " ").replace(MARKDOWN, "").trim();
}

function businessLine(
  siteUrl: string,
  business: BookingPublicBusiness
): string | null {
  const [path] = businessPaths([business.slug]);
  const name = plain(business.name);
  if (!(path && name)) {
    return null;
  }
  const place = [plain(business.category), plain(business.city)]
    .filter(Boolean)
    .join(", ");
  const about = [place, plain(business.short_description)]
    .filter(Boolean)
    .join(". ");
  const link = `- [${name}](${absoluteUrl(siteUrl, path)})`;
  return about ? `${link}: ${about}` : link;
}

/**
 * The llms.txt body. `businesses` is null when the list could not be read; the
 * file then says so instead of claiming there are none.
 */
export function buildLlmsText(
  siteUrl: string,
  businesses: readonly BookingPublicBusiness[] | null
): string {
  const lines = (businesses ?? [])
    .map((business) => businessLine(siteUrl, business))
    .filter((line): line is string => line !== null);
  let listing = lines;
  if (businesses === null) {
    listing = [
      "The list of businesses could not be read just now. Each business is also listed on the home page.",
    ];
  } else if (lines.length === 0) {
    listing = ["No businesses are listed yet."];
  }
  return [
    "# Barrels Bookings",
    "",
    "> Book an appointment online with Grenada businesses. Each business has its own booking page, with its services, prices and open times.",
    "",
    "Barrels Bookings is made by Barrels Grenada (https://barrels.gd/). A customer picks a service and a time, gives their details, and gets an email with a link to view, change or cancel the booking.",
    "",
    "## Pages",
    "",
    `- [Barrels Bookings home](${absoluteUrl(siteUrl, "/")}): every business that takes bookings online, with search and business types.`,
    "",
    "## Businesses taking bookings",
    "",
    ...listing,
    "",
  ].join("\n");
}
