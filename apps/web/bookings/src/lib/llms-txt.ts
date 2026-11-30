// llms.txt (llmstxt.org) for Barrels Bookings: public facts only, from the
// same listing the home page and the sitemap use.

import type { BookingPublicBusiness } from "@barrelsgd/api-client";
import { llmsPlain, llmsText } from "@barrelsgd/ui/lib/llms-txt";
import { absoluteUrl } from "@barrelsgd/ui/lib/seo";
import { businessPaths } from "@/lib/sitemap";

function about(business: BookingPublicBusiness): string {
  const place = [llmsPlain(business.category), llmsPlain(business.city)]
    .filter(Boolean)
    .join(", ");
  return [place, llmsPlain(business.short_description)]
    .filter(Boolean)
    .join(". ");
}

/**
 * The llms.txt body. `businesses` is null when the list could not be read; the
 * file then says so instead of claiming there are none.
 */
export function buildLlmsText(
  siteUrl: string,
  businesses: readonly BookingPublicBusiness[] | null
): string {
  const links = (businesses ?? []).flatMap((business) => {
    const [path] = businessPaths([business.slug]);
    return path
      ? [
          {
            title: business.name,
            url: absoluteUrl(siteUrl, path),
            description: about(business),
          },
        ]
      : [];
  });
  return llmsText({
    name: "Barrels Bookings",
    summary:
      "Book an appointment online with Grenada businesses. Each business has its own booking page, with its services, prices and open times.",
    details:
      "Barrels Bookings is made by Barrels Grenada (https://barrels.gd/). A customer picks a service and a time, gives their details, and gets an email with a link to view, change or cancel the booking.",
    sections: [
      {
        heading: "Pages",
        links: [
          {
            title: "Barrels Bookings home",
            url: absoluteUrl(siteUrl, "/"),
            description:
              "every business that takes bookings online, with search and business types.",
          },
        ],
      },
      {
        heading: "Businesses taking bookings",
        links,
        empty:
          businesses === null
            ? "The list of businesses could not be read just now. Each business is also listed on the home page."
            : "No businesses are listed yet.",
      },
    ],
  });
}
