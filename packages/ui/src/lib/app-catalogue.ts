/**
 * The one catalogue of Barrels apps (#2475). The barrels.gd store and the
 * shared app launcher (`./app-launcher`) both read it, so an app is listed,
 * announced or kept out of sight in one place.
 *
 * `status` is the owner's choice of 3 Dec 2026 for each app: "live" (shown),
 * "soon" (shown as coming soon) or "hidden" (never listed). Names, summaries
 * and categories are the owner-reviewed list the choices were made on. Plain
 * data only: no icons and no React, so any site can import it.
 */

export type AppStatus = "live" | "soon" | "hidden";

/** "pwa" is a phone-first installable app; "web" opens as a website. */
export type AppKind = "web" | "pwa";

export const APP_CATEGORIES = [
  { id: "events", label: "Events and tickets" },
  { id: "bookings", label: "Bookings and appointments" },
  { id: "commerce", label: "Shops and commerce" },
  { id: "weather", label: "Weather and warnings (Met Service)" },
  {
    id: "airport",
    label: "Airport, transport and staff (Airports Authority)",
  },
  { id: "people", label: "People and work" },
  { id: "account", label: "Your Barrels account" },
  { id: "news", label: "News and civic" },
  { id: "health", label: "Health" },
  { id: "barrels", label: "Barrels company, services and platform" },
  { id: "clients", label: "Other client work" },
] as const;

export type AppCategoryId = (typeof APP_CATEGORIES)[number]["id"];

export interface CatalogueApp {
  readonly category: AppCategoryId;
  readonly id: string;
  /** Set only where the repository knows how the app is delivered. */
  readonly kind?: AppKind;
  readonly name: string;
  /**
   * A staff tool. The launcher shows it only to people who joined it,
   * whatever `status` says; the store follows `status` alone.
   */
  readonly staff: boolean;
  readonly status: AppStatus;
  /** One line on what the app is. Left out where none has been written. */
  readonly summary?: string;
  /**
   * Production address (`docs/deployment.md`, canonical app domains). Only on
   * live apps whose host is known. The launcher takes addresses from each
   * host's own environment instead, so staging links stay on staging.
   */
  readonly url?: string;
}

/** A catalogue entry that may be listed: its status is never "hidden". */
export type PublicCatalogueApp = CatalogueApp & {
  readonly status: Exclude<AppStatus, "hidden">;
};

// Every app, hidden ones included. Not exported: read it through the
// selectors below, which never return a hidden app.
const CATALOGUE: readonly CatalogueApp[] = [
  {
    category: "events",
    id: "events",
    kind: "web",
    name: "Events",
    staff: false,
    status: "live",
    summary: "Listings, tickets, organiser console",
    url: "https://events.barrels.gd",
  },
  {
    category: "events",
    id: "printix",
    kind: "pwa",
    name: "Printix Scanner",
    staff: false,
    status: "live",
    summary: "Scans tickets at the gate",
    url: "https://scan.barrels.gd",
  },
  {
    category: "events",
    id: "event-weather",
    name: "Event weather",
    staff: false,
    status: "hidden",
    summary: "Weather outlook for organisers",
  },
  {
    category: "bookings",
    id: "bookings",
    kind: "web",
    name: "Bookings",
    staff: false,
    status: "live",
    summary: "Appointment booking for businesses and their customers",
    url: "https://bookings.barrels.gd",
  },
  {
    category: "bookings",
    id: "babydoll",
    kind: "web",
    name: "Babydoll Beauty Bar",
    staff: false,
    status: "live",
    summary: "Studio website",
    url: "https://babydollbeautybar.com",
  },
  {
    category: "bookings",
    id: "automotive",
    name: "Automotive",
    staff: false,
    status: "soon",
    summary: "Garages and car services",
  },
  {
    category: "bookings",
    id: "taxi",
    name: "Taxi",
    staff: false,
    status: "hidden",
    summary: "Taxi booking",
  },
  {
    category: "commerce",
    id: "shop-keeper",
    name: "Shop Keeper",
    staff: false,
    status: "soon",
    summary: "Corner-shop sales, stock and credit book",
  },
  {
    category: "commerce",
    id: "salesbus",
    name: "Salesbus",
    staff: false,
    status: "soon",
    summary: "Distributor van orders and deliveries",
  },
  {
    category: "commerce",
    id: "barrels-shop",
    name: "Barrels Shop",
    staff: false,
    status: "soon",
    summary: "Online shop for merchants",
  },
  {
    category: "commerce",
    id: "homegrown",
    name: "Homegrown",
    staff: false,
    status: "soon",
    summary: "Local produce and makers",
  },
  {
    category: "commerce",
    id: "delivery",
    name: "Delivery",
    staff: false,
    status: "soon",
    summary: "Local delivery",
  },
  {
    category: "commerce",
    id: "weather-retail",
    name: "Weather-aware retail",
    staff: false,
    status: "hidden",
    summary: "Stock suggestions before rain and holidays",
  },
  {
    category: "commerce",
    id: "cost-of-living",
    name: "Cost-of-living monitor",
    staff: false,
    status: "hidden",
    summary: "Price of a standard basket",
  },
  {
    category: "commerce",
    id: "pay-invoice",
    name: "Pay and Invoice",
    staff: false,
    status: "hidden",
    summary: "Invoices, receipts, payment links",
  },
  {
    category: "commerce",
    id: "barrels-business",
    name: "Barrels Business",
    staff: false,
    status: "soon",
    summary: "One workspace for a business",
  },
  {
    category: "commerce",
    id: "digital-address",
    name: "Grenada digital address",
    staff: false,
    status: "hidden",
    summary: "Location codes for delivery and taxis",
  },
  {
    category: "weather",
    id: "weather",
    kind: "web",
    name: "Weather",
    staff: false,
    status: "live",
    summary: "Public forecasts, observations and warnings",
    url: "https://weather.barrels.gd",
  },
  {
    category: "weather",
    id: "alert-hub",
    kind: "web",
    name: "Alert hub",
    staff: false,
    status: "live",
    summary: "Public warnings, map and history",
    url: "https://cap.barrels.gd",
  },
  {
    category: "weather",
    id: "public-guides",
    name: "Public guides",
    staff: false,
    status: "live",
    summary: "Preparedness and how-to pages",
  },
  {
    category: "weather",
    id: "model-dashboard",
    name: "Model dashboard",
    staff: true,
    status: "soon",
    summary: "Raw model charts for approved organisations",
  },
  {
    category: "weather",
    id: "content-editor",
    name: "Content editor",
    staff: true,
    status: "hidden",
    summary: "Where Met Service staff write posts",
  },
  {
    category: "weather",
    id: "met-phone-app",
    name: "Met Service phone app",
    staff: false,
    status: "soon",
    summary: "Installable public weather app",
  },
  {
    category: "weather",
    id: "evidence-library",
    name: "Evidence library",
    staff: true,
    status: "soon",
    summary: "Met Service reports in one place",
  },
  {
    category: "weather",
    id: "surface",
    name: "Climate database (SURFACE)",
    staff: true,
    status: "soon",
    summary: "Climate data for Met Service staff",
  },
  {
    category: "weather",
    id: "wis2box",
    name: "Data exchange (wis2box)",
    staff: true,
    status: "soon",
    summary: "Weather data exchange with the world",
  },
  {
    category: "weather",
    id: "marine-planner",
    name: "Marine activity planner",
    staff: false,
    status: "hidden",
    summary: "Sea conditions for fishing and sailing",
  },
  {
    category: "weather",
    id: "water-intelligence",
    name: "Water intelligence",
    staff: false,
    status: "hidden",
    summary: "Rainwater harvesting estimates",
  },
  {
    category: "airport",
    id: "mbia",
    name: "Airport",
    staff: false,
    status: "hidden",
    summary: "Passenger flights and airport weather",
  },
  {
    category: "airport",
    id: "gaa-admin",
    name: "Staff portal",
    staff: true,
    status: "hidden",
    summary: "Forecast desk, register, roster, HR forms",
  },
  {
    category: "airport",
    id: "staff-bus",
    name: "Staff bus app",
    staff: true,
    status: "hidden",
    summary: "Staff transport on the phone",
  },
  {
    category: "airport",
    id: "janitor",
    name: "Janitor app",
    staff: true,
    status: "hidden",
    summary: "Cleaning rounds and checks",
  },
  {
    category: "airport",
    id: "it-desk",
    name: "IT service desk",
    staff: true,
    status: "hidden",
    summary: "Support tickets and requisitions",
  },
  {
    category: "airport",
    id: "quality-docs",
    name: "Quality documents",
    staff: true,
    status: "hidden",
    summary: "Document control",
  },
  {
    category: "airport",
    id: "airport-parking",
    name: "Airport parking",
    staff: false,
    status: "hidden",
    summary: "Parking for staff and customers",
  },
  {
    category: "airport",
    id: "flyer-rewards",
    name: "Flyer rewards",
    staff: false,
    status: "hidden",
    summary: "Points for passengers",
  },
  {
    category: "airport",
    id: "gaa-website",
    name: "Airports Authority website",
    staff: false,
    status: "hidden",
    summary: "Corporate site",
  },
  {
    category: "airport",
    id: "bus",
    name: "Bus",
    staff: false,
    status: "hidden",
    summary: "Public bus information",
  },
  {
    category: "airport",
    id: "park",
    name: "Park",
    staff: false,
    status: "hidden",
    summary: "Public parking",
  },
  {
    category: "people",
    id: "hr",
    name: "HR",
    staff: true,
    status: "soon",
    summary: "Staff records and leave for any organisation",
  },
  {
    category: "people",
    id: "jobs",
    name: "Barrels Jobs",
    staff: false,
    status: "soon",
    summary: "Jobs board",
  },
  {
    category: "people",
    id: "education",
    name: "Barrels Education",
    staff: false,
    status: "soon",
    summary: "Learning product",
  },
  {
    category: "people",
    id: "academy",
    name: "Barrels Academy",
    staff: false,
    status: "hidden",
    summary: "Training and workshops",
  },
  {
    category: "people",
    id: "knowledge",
    name: "Barrels Knowledge",
    staff: false,
    status: "soon",
    summary: "Ask-anything search over documents",
  },
  {
    category: "account",
    id: "account",
    kind: "web",
    name: "Account",
    staff: false,
    status: "live",
    summary: "Profile, photo, security, my bookings and tickets",
    url: "https://account.barrels.gd",
  },
  {
    category: "account",
    id: "daily-home",
    name: "Barrels daily home",
    staff: false,
    status: "soon",
    summary: "One front door to a person’s activity",
  },
  {
    category: "account",
    id: "passport",
    name: "Barrels Passport",
    staff: false,
    status: "soon",
    summary: "Stamp cards, points and badges",
  },
  {
    category: "account",
    id: "community",
    name: "Community app",
    staff: false,
    status: "soon",
    summary: "Profiles, following and posts",
  },
  {
    category: "news",
    id: "signal",
    kind: "web",
    name: "Signal",
    staff: false,
    status: "live",
    summary: "News and daily briefing reader",
    url: "https://signal.barrels.gd",
  },
  {
    category: "news",
    id: "elections",
    kind: "web",
    name: "Elections",
    staff: false,
    status: "live",
    summary: "Election coverage and history",
    url: "https://elections.barrels.gd",
  },
  {
    category: "news",
    id: "streaming",
    name: "Streaming and media",
    staff: false,
    status: "soon",
    summary: "Local streaming with a creator portal",
  },
  {
    category: "health",
    id: "health",
    name: "Barrels Health",
    staff: false,
    status: "soon",
    summary: "Clinic software with the medical record",
  },
  {
    category: "barrels",
    id: "barrels-home",
    kind: "web",
    name: "Barrels Grenada",
    staff: false,
    status: "live",
    summary: "The company homepage",
    url: "https://barrels.gd",
  },
  {
    category: "barrels",
    id: "commit",
    kind: "web",
    name: "Commit",
    staff: false,
    status: "live",
    summary: "Engineering blog, one post per release",
    url: "https://commit.barrels.gd",
  },
  {
    category: "barrels",
    id: "barrels-admin",
    name: "Admin console",
    staff: true,
    status: "hidden",
    summary: "Barrels staff control panel",
  },
  {
    category: "barrels",
    id: "subscriptions",
    name: "App subscriptions",
    staff: false,
    status: "soon",
    summary: "Plan and billing screens inside each app",
  },
  {
    category: "barrels",
    id: "docs",
    kind: "web",
    name: "Docs",
    staff: false,
    status: "live",
    summary: "Documentation and developer portal",
    url: "https://docs.barrels.gd",
  },
  {
    category: "barrels",
    id: "status-page",
    name: "Status page",
    staff: false,
    status: "hidden",
    summary: "Shows whether each service is up",
  },
  {
    category: "clients",
    id: "gdb-website",
    name: "Development Bank website",
    staff: false,
    status: "hidden",
    summary: "New information website for the client",
  },
  {
    category: "clients",
    id: "gdb-app",
    name: "Development Bank customer app",
    staff: false,
    status: "hidden",
    summary: "Banking tasks online",
  },
];

function isPublic(app: CatalogueApp): app is PublicCatalogueApp {
  return app.status !== "hidden";
}

const PUBLIC_APPS: readonly PublicCatalogueApp[] = CATALOGUE.filter(isPublic);

/** Every id in the catalogue, hidden ones included. Ids only, no details. */
export const APP_CATALOGUE_IDS: readonly string[] = CATALOGUE.map(
  (app) => app.id
);

/** Live and coming-soon apps, in catalogue order. */
export function publicApps(): readonly PublicCatalogueApp[] {
  return PUBLIC_APPS;
}

/** Apps people can open today. */
export function liveApps(): readonly PublicCatalogueApp[] {
  return PUBLIC_APPS.filter((app) => app.status === "live");
}

/** Apps announced as coming soon. */
export function comingSoonApps(): readonly PublicCatalogueApp[] {
  return PUBLIC_APPS.filter((app) => app.status === "soon");
}

/** Live and coming-soon apps of one category. */
export function appsInCategory(
  category: AppCategoryId
): readonly PublicCatalogueApp[] {
  return PUBLIC_APPS.filter((app) => app.category === category);
}

/** One live or coming-soon app. A hidden or unknown id gives `undefined`. */
export function appById(id: string): PublicCatalogueApp | undefined {
  return PUBLIC_APPS.find((app) => app.id === id);
}

/**
 * The status of any catalogue id, hidden ones included, and nothing else
 * about it. `undefined` when the id is not in the catalogue. For gates such
 * as the launcher's; listings use the selectors above.
 */
export function appStatus(id: string): AppStatus | undefined {
  return CATALOGUE.find((app) => app.id === id)?.status;
}

/** Whether the catalogue marks the id as a staff tool. */
export function isStaffApp(id: string): boolean {
  return CATALOGUE.some((app) => app.id === id && app.staff);
}
