// Everything the client may change lives here: booking link, address,
// appointment wording, services and prices, packages, reviews and social links. Prices mirror the
// client's Acuity booking page (babydollgnd.as.me); keep them in step.

export const SITE_URL = "https://babydollbeautybar.com";
export const BOOKING_URL = "https://babydollgnd.as.me";
/**
 * Where every Book button goes. Temporarily the studio's Acuity scheduling
 * page (owner, 4 Dec 2026); it goes back to the studio's page on the Barrels
 * bookings site (https://bookings.barrels.gd/babydoll-beauty-bar) at the January 2027 relaunch. If it is ever set to null, every Book button opens the
 * Acuity page above instead. This site itself takes no bookings: it is static.
 * When you change it, also change the /book redirect in public/_redirects and
 * vercel.json, which point at the same address.
 */
export const ONLINE_BOOKING_URL: string | null =
  "https://babydollgnd.as.me/schedule/2832ae3c";
export const INSTAGRAM_DM_URL = "https://ig.me/m/babydoll.gnd";
export const INSTAGRAM_HANDLE = "@babydoll.gnd";
/** The studio's one business number: phone calls and WhatsApp both use it. */
export const PHONE = {
  display: "+1 473 420 7747",
  href: "tel:+14734207747",
} as const;
export const WHATSAPP_URL = "https://wa.me/14734207747";
export const EMAIL = {
  address: "hello@babydollbeautybar.com",
  href: "mailto:hello@babydollbeautybar.com",
} as const;

/**
 * The four ways to message the studio, in the order both the Contact and the
 * Training pages show them. `title` is the Contact page's card heading and
 * `label` the Training page's compact link. WhatsApp and Instagram open a new
 * tab; phone and email do not.
 */
export const CONTACT_CHANNELS = [
  {
    id: "whatsapp",
    title: "Message on WhatsApp",
    label: "WhatsApp",
    detail: PHONE.display,
    href: WHATSAPP_URL,
    newTab: true,
  },
  {
    id: "call",
    title: "Call",
    label: "Call",
    detail: PHONE.display,
    href: PHONE.href,
    newTab: false,
  },
  {
    id: "instagram",
    title: "Message on Instagram",
    label: "Instagram",
    detail: INSTAGRAM_HANDLE,
    href: INSTAGRAM_DM_URL,
    newTab: true,
  },
  {
    id: "email",
    title: "Email us",
    label: "Email",
    detail: EMAIL.address,
    href: EMAIL.href,
    newTab: false,
  },
] as const;
// The client's Google Business Profile: review form and public profile.
export const GOOGLE_REVIEW_URL = "https://g.page/r/CXicqwbsBju0EAE/review";
export const GOOGLE_PROFILE_URL = "https://share.google/lqfZTCWbyABRADcTp";
export const MAPS_URL =
  "https://www.google.com/maps/search/?api=1&query=Rose+Garden+Apartments+Lower+Mont+Tout+St+George%27s+Grenada";

export const BUSINESS = {
  name: "Babydoll Beauty Bar",
  legalName: "Baby Doll Beauty Bar",
  tagline: "Elevating lashes, brows & skin in Grenada",
  founder: "Jeriann Marryshow-Fleming",
  address: [
    "Rose Garden Apartments",
    "Lower Mont Tout",
    "St. George's, Grenada",
  ],
  appointmentOnly: "By appointment only",
} as const;

export const RATING = { score: "5.0", count: 41 } as const;

/** The studio works by appointment only: there are no opening hours to show. */
export const APPOINTMENTS = {
  heading: "Appointments",
  note: "Book online and choose a time that suits you. Walk-ins can't be seen.",
  action: "Book online",
} as const;

export const SOCIALS = [
  {
    name: "Instagram",
    handle: INSTAGRAM_HANDLE,
    href: "https://instagram.com/babydoll.gnd",
  },
  {
    name: "TikTok",
    handle: "@babydoll.gnd",
    href: "https://www.tiktok.com/@babydoll.gnd",
  },
  {
    name: "Facebook",
    handle: "Babydoll Beauty Bar",
    href: "https://www.facebook.com/profile.php?id=61557287381638",
  },
] as const;

export const NAV = [
  { href: "/", label: "Home" },
  { href: "/services", label: "Services" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/about", label: "About us" },
  { href: "/training", label: "Training" },
  { href: "/contact", label: "Contact us" },
] as const;

export const CONSULTATION_PRICE = 50;

export interface Service {
  /** Add-ons are booked with another service, so they get no Book link. */
  addOn?: boolean;
  description?: string;
  name: string;
  note?: string;
  price: number;
}
export interface ServiceGroup {
  services: Service[];
  title: string;
}
export interface ServiceCategory {
  groups: [ServiceGroup, ServiceGroup];
  id: "lashes" | "brows" | "skin";
  /** One line shown above the category's lists. */
  intro?: string;
  label: string;
}

export const SERVICE_MENU: ServiceCategory[] = [
  {
    id: "lashes",
    intro: "New clients: book a consultation first",
    label: "Lashes",
    groups: [
      {
        title: "Lash full sets",
        services: [
          {
            name: "Luxe Classic",
            price: 210,
            description:
              "One extension per natural lash. Length and definition with a light, everyday feel.",
            note: "Consultation required",
          },
          {
            name: "Hybrid",
            price: 225,
            description:
              "Classic and volume lashes combined for a fuller, textured look that still feels light.",
          },
          {
            name: "Volume",
            price: 245,
            description:
              "Several lightweight extensions per natural lash for bold, full-bodied glamour.",
          },
        ],
      },
      {
        title: "Lash maintenance",
        services: [
          {
            name: "Lash touch-up",
            price: 65,
            description: "At one week, to keep fullness at its best.",
          },
          {
            name: "Refill, 2–3 weeks",
            price: 130,
            description: "Fills the gaps and keeps your set full.",
            note: "Book while 40%+ of extensions remain",
          },
          {
            name: "Professional removal",
            price: 45,
            description: "Safe removal that protects your natural lashes.",
          },
        ],
      },
    ],
  },
  {
    id: "brows",
    label: "Brows",
    groups: [
      {
        title: "Brow shape & tint",
        services: [
          {
            name: "Signature brow sculpt & wax",
            price: 40,
            description:
              "A custom shape mapped to your features, finished clean.",
          },
          {
            name: "Hybrid brow tint / stain",
            price: 60,
            description: "Tint only, for depth and definition.",
          },
          {
            name: "Hybrid brow tint & wax",
            price: 100,
            description: "Shaped and tinted for a natural, long-lasting look.",
          },
        ],
      },
      {
        title: "Brow lamination",
        services: [
          {
            name: "Brow lamination",
            price: 180,
            description:
              "Smooths and sets your natural hairs for a fluffy, defined brow that lasts up to 6 weeks.",
          },
          {
            name: "Lamination maintenance",
            price: 100,
            description:
              "At 2–3 weeks: a tint refresh and treatment to lift, shape and define.",
          },
          {
            name: "Deluxe brow add-on",
            price: 50,
            description: "Add to any brow service.",
            addOn: true,
          },
          {
            name: "Brow treatment add-on",
            price: 20,
            description: "Add to any brow service.",
            addOn: true,
          },
        ],
      },
    ],
  },
  {
    id: "skin",
    label: "Facials & waxing",
    groups: [
      {
        title: "Facials",
        services: [
          {
            name: "Custom facial",
            price: 180,
            description:
              "Tailored to your skin: cleanse, exfoliation, extractions where needed, a customised mask, facial massage and targeted finishing products.",
          },
        ],
      },
      {
        title: "Facial waxing",
        services: [
          { name: "Upper lip", price: 15 },
          { name: "Chin", price: 25 },
        ],
      },
    ],
  },
];

export const PACKAGES = [
  {
    name: "Babydoll Essential",
    price: 300,
    includes: ["Any lash full set", "Hybrid brow tint & wax"],
    description:
      "Your signature lash and brow pairing for a polished, put-together look.",
  },
  {
    name: "The Pretty Doll",
    price: 450,
    includes: ["Any lash full set", "Hybrid brow tint & wax", "Express facial"],
    description: "Leave polished from lashes to skin.",
    featured: "Most complete reset",
  },
  {
    name: "The Luxe Doll",
    price: 550,
    includes: ["Any lash full set", "Brow lamination", "Custom facial"],
    description:
      "The full Babydoll experience, with elevated lash, brow and skincare services.",
  },
] as const;

// Public reviews (originally on Fresha). The client confirms permission to
// quote them by first name and initial.
export const REVIEWS = [
  {
    quote: "Best service, very comfortable, and Babydoll you are awesome!",
    name: "Mikki R.",
    service: "Textured lash extensions",
  },
  {
    quote:
      "She took the time to carefully explain each step and answered any questions I had.",
    name: "Chirelle R.",
    service: "Classic lash extensions",
  },
  {
    quote: "Very professional. Lovely intimate and calming environment.",
    name: "Kassie C.",
    service: "Classic lash extensions",
  },
] as const;

export type PortfolioCategory = "lashes" | "brows" | "skin";
// Studio photos, sent by the client with her clients' consent (29 Nov 2026).
// Files live in public/portfolio/ (resized, camera metadata removed). Captions
// are generic until the client names the service behind each photo; do not
// guess a service name. Every entry needs a unique `image`.
export const PORTFOLIO: {
  label: string;
  category: PortfolioCategory;
  size?: "tall" | "wide";
  image: string;
  alt: string;
}[] = [
  {
    label: "Lash extensions",
    category: "lashes",
    size: "tall",
    image: "/portfolio/lashes-01.jpg",
    alt: "Client with full lash extensions and a gold chain, looking at the camera",
  },
  {
    label: "Lash extensions",
    category: "lashes",
    size: "tall",
    image: "/portfolio/lashes-02.jpg",
    alt: "Smiling client with soft lash extensions and a gold name necklace",
  },
  {
    label: "Brows and lashes",
    category: "brows",
    image: "/portfolio/brows-01.jpg",
    alt: "Client on the pink studio bed with shaped brows and lash extensions",
  },
  {
    label: "Lash extensions",
    category: "lashes",
    image: "/portfolio/lashes-03.jpg",
    alt: "Close-up of lash extensions on a client with twisted braids",
  },
  {
    label: "Lash extensions",
    category: "lashes",
    size: "wide",
    image: "/portfolio/lashes-04.jpg",
    alt: "Client lying on the studio bed after a lash set, hands framing her face",
  },
  {
    label: "Lash extensions",
    category: "lashes",
    image: "/portfolio/lashes-05.jpg",
    alt: "Client with a curly bun and lash extensions, sitting on the studio bed",
  },
  {
    label: "Shaped brows",
    category: "brows",
    image: "/portfolio/brows-02.jpg",
    alt: "Client in a blue head scarf framing her shaped brows with her hands",
  },
  {
    label: "Lash extensions",
    category: "lashes",
    image: "/portfolio/lashes-06.jpg",
    alt: "Client with curly hair and lash extensions on the studio bed",
  },
  {
    label: "Lash extensions",
    category: "lashes",
    image: "/portfolio/lashes-07.jpg",
    alt: "Lash extensions seen from above on a client with twisted braids",
  },
  {
    label: "Lash extensions",
    category: "lashes",
    size: "wide",
    image: "/portfolio/lashes-08.jpg",
    alt: "Smiling client with curly hair after her lash appointment",
  },
  {
    label: "Lash extensions",
    category: "lashes",
    image: "/portfolio/lashes-09.jpg",
    alt: "Client with a finished lash set, photographed from above",
  },
  {
    label: "Lash extensions",
    category: "lashes",
    image: "/portfolio/lashes-10.jpg",
    alt: "Close-up of a lash set and glowing skin",
  },
];

// DRAFT: course names and outlines await the client's confirmation.
export const COURSES = [
  {
    name: "Classic lash",
    audience: "For beginners. The foundation of every set.",
    topics: [
      "Lash anatomy and safety",
      "Isolation and placement",
      "Live model practice",
    ],
  },
  {
    name: "Hybrid & volume",
    audience: "For artists who already work in classic.",
    topics: ["Fan making", "Mapping and styling", "Retention and aftercare"],
  },
  {
    name: "Brow lamination & tint",
    audience: "Shape, set and tint for a fuller brow.",
    topics: ["Brow mapping", "Lamination steps and timing", "Tint selection"],
  },
] as const;

/** Every price on the site is in Eastern Caribbean dollars, shown as "EC$120". */
export const CURRENCY_PREFIX = "EC$";
export const formatPrice = (amount: number) => `${CURRENCY_PREFIX}${amount}`;
