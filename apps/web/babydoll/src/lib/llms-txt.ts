// llms.txt (llmstxt.org) for the Babydoll Beauty Bar site: the client's own
// facts, services, prices and packages from src/data/site.ts, so assistants
// quote the same menu the site shows.

import { llmsText } from "@barrelsgd/ui/lib/llms-txt";
import {
  BUSINESS,
  CONSULTATION_PRICE,
  EMAIL,
  formatPrice,
  NAV,
  PACKAGES,
  PHONE,
  SERVICE_MENU,
  SITE_URL,
} from "@/data/site";
import { siteBookingLink } from "@/lib/book-link";

const page = (href: string) =>
  href === "/" ? `${SITE_URL}/` : `${SITE_URL}${href}`;

export function buildLlmsText(): string {
  const services = SERVICE_MENU.flatMap((category) =>
    category.groups.flatMap((group) =>
      group.services.map((service) => ({
        title: `${category.label}: ${service.name}`,
        url: page("/services"),
        description: [
          formatPrice(service.price),
          service.addOn ? "Add-on, booked with another service" : "",
          service.description ?? "",
          service.note ?? "",
        ]
          .filter(Boolean)
          .join(". "),
      }))
    )
  );
  return llmsText({
    name: BUSINESS.name,
    summary: `${BUSINESS.tagline}. Lash extensions, sculpted brows and custom facials in St. George's, Grenada. ${BUSINESS.appointmentOnly}.`,
    details: `Studio: ${BUSINESS.address.join(", ")}. Founder: ${BUSINESS.founder}. Book online at ${siteBookingLink().href}. Phone and WhatsApp ${PHONE.display}; email ${EMAIL.address}. Prices are in Eastern Caribbean dollars (EC$); a consultation is ${formatPrice(CONSULTATION_PRICE)}.`,
    sections: [
      {
        heading: "Pages",
        links: NAV.map((item) => ({ title: item.label, url: page(item.href) })),
      },
      {
        heading: "Book",
        links: [
          {
            title: "Book an appointment",
            url: siteBookingLink().href,
            description: "the studio's online booking page.",
          },
        ],
      },
      { heading: "Services and prices", links: services },
      {
        heading: "Packages",
        links: PACKAGES.map((offer) => ({
          title: offer.name,
          url: page("/services"),
          description: `${formatPrice(offer.price)}. ${offer.includes.join(", ")}. ${offer.description}`,
        })),
      },
    ],
  });
}
