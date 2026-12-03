/**
 * The one catalogue of Barrels apps that may be listed (#2475). The barrels.gd
 * store reads it; the shared app launcher reads only the statuses
 * (`./app-status`), so an app is listed, announced or kept out of sight in one
 * place.
 *
 * Only live and coming-soon apps have an entry. A hidden app is an id and a
 * status in `./app-status` and nothing more: `DETAILS` is keyed by
 * `PublicAppId`, so giving a hidden app a name or summary is a type error.
 * Names, summaries and categories are the owner-reviewed list the choices
 * were made on. Plain data only: no icons and no React. Whether an app is a
 * staff tool is the launcher's `staff` flag (`./app-launcher`), not repeated
 * here.
 */
import {
  APP_STATUS,
  type AppId,
  type AppStatus,
  type PublicAppId,
} from "./app-status";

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

interface AppDetails {
  readonly category: AppCategoryId;
  /** Set only where the repository knows how the app is delivered. */
  readonly kind?: AppKind;
  readonly name: string;
  /** One line on what the app is. Left out where none has been written. */
  readonly summary?: string;
  /**
   * Production address (`docs/deployment.md`, canonical app domains). Only on
   * live apps whose host is known. The launcher takes addresses from each
   * host's own environment instead, so staging links stay on staging.
   */
  readonly url?: string;
}

/** A live or coming-soon app. There is no such record for a hidden app. */
export interface CatalogueApp extends AppDetails {
  readonly id: PublicAppId;
  readonly status: Exclude<AppStatus, "hidden">;
}

const DETAILS: Readonly<Record<PublicAppId, AppDetails>> = {
  events: {
    category: "events",
    kind: "web",
    name: "Events",
    summary: "Listings, tickets, organiser console",
    url: "https://events.barrels.gd",
  },
  printix: {
    category: "events",
    kind: "pwa",
    name: "Printix Scanner",
    summary: "Scans tickets at the gate",
    url: "https://scan.barrels.gd",
  },
  bookings: {
    category: "bookings",
    kind: "web",
    name: "Bookings",
    summary: "Appointment booking for businesses and their customers",
    url: "https://bookings.barrels.gd",
  },
  babydoll: {
    category: "bookings",
    kind: "web",
    name: "Babydoll Beauty Bar",
    summary: "Studio website",
    url: "https://babydollbeautybar.com",
  },
  automotive: {
    category: "bookings",
    name: "Automotive",
    summary: "Garages and car services",
  },
  "shop-keeper": {
    category: "commerce",
    name: "Shop Keeper",
    summary: "Corner-shop sales, stock and credit book",
  },
  salesbus: {
    category: "commerce",
    name: "Salesbus",
    summary: "Distributor van orders and deliveries",
  },
  "barrels-shop": {
    category: "commerce",
    name: "Barrels Shop",
    summary: "Online shop for merchants",
  },
  homegrown: {
    category: "commerce",
    name: "Homegrown",
    summary: "Local produce and makers",
  },
  delivery: {
    category: "commerce",
    name: "Delivery",
    summary: "Local delivery",
  },
  "barrels-business": {
    category: "commerce",
    name: "Barrels Business",
    summary: "One workspace for a business",
  },
  weather: {
    category: "weather",
    kind: "web",
    name: "Weather",
    summary: "Public forecasts, observations and warnings",
    url: "https://weather.barrels.gd",
  },
  "alert-hub": {
    category: "weather",
    kind: "web",
    name: "Alert hub",
    summary: "Public warnings, map and history",
    url: "https://cap.barrels.gd",
  },
  "public-guides": {
    category: "weather",
    name: "Public guides",
    summary: "Preparedness and how-to pages",
  },
  "model-dashboard": {
    category: "weather",
    name: "Model dashboard",
    summary: "Raw model charts for approved organisations",
  },
  "met-phone-app": {
    category: "weather",
    name: "Met Service phone app",
    summary: "Installable public weather app",
  },
  "evidence-library": {
    category: "weather",
    name: "Evidence library",
    summary: "Met Service reports in one place",
  },
  surface: {
    category: "weather",
    name: "Climate database (SURFACE)",
    summary: "Climate data for Met Service staff",
  },
  wis2box: {
    category: "weather",
    name: "Data exchange (wis2box)",
    summary: "Weather data exchange with the world",
  },
  hr: {
    category: "people",
    name: "HR",
    summary: "Staff records and leave for any organisation",
  },
  jobs: {
    category: "people",
    name: "Barrels Jobs",
    summary: "Jobs board",
  },
  education: {
    category: "people",
    name: "Barrels Education",
    summary: "Learning product",
  },
  knowledge: {
    category: "people",
    name: "Barrels Knowledge",
    summary: "Ask-anything search over documents",
  },
  account: {
    category: "account",
    kind: "web",
    name: "Account",
    summary: "Profile, photo, security, my bookings and tickets",
    url: "https://account.barrels.gd",
  },
  "daily-home": {
    category: "account",
    name: "Barrels daily home",
    summary: "One front door to a person’s activity",
  },
  passport: {
    category: "account",
    name: "Barrels Passport",
    summary: "Stamp cards, points and badges",
  },
  community: {
    category: "account",
    name: "Community app",
    summary: "Profiles, following and posts",
  },
  signal: {
    category: "news",
    kind: "web",
    name: "Signal",
    summary: "News and daily briefing reader",
    url: "https://signal.barrels.gd",
  },
  elections: {
    category: "news",
    kind: "web",
    name: "Elections",
    summary: "Election coverage and history",
    url: "https://elections.barrels.gd",
  },
  streaming: {
    category: "news",
    name: "Streaming and media",
    summary: "Local streaming with a creator portal",
  },
  health: {
    category: "health",
    name: "Barrels Health",
    summary: "Clinic software with the medical record",
  },
  "barrels-home": {
    category: "barrels",
    kind: "web",
    name: "Barrels Grenada",
    summary: "The company homepage",
    url: "https://barrels.gd",
  },
  commit: {
    category: "barrels",
    kind: "web",
    name: "Commit",
    summary: "Engineering blog, one post per release",
    url: "https://commit.barrels.gd",
  },
  subscriptions: {
    category: "barrels",
    name: "App subscriptions",
    summary: "Plan and billing screens inside each app",
  },
  docs: {
    category: "barrels",
    kind: "web",
    name: "Docs",
    summary: "Documentation and developer portal",
    url: "https://docs.barrels.gd",
  },
};

function isPublicAppId(id: AppId): id is PublicAppId {
  return APP_STATUS[id] !== "hidden";
}

// In the order of `APP_STATUS`.
const PUBLIC_APPS: readonly CatalogueApp[] = (
  Object.keys(APP_STATUS) as AppId[]
)
  .filter(isPublicAppId)
  .map((id) => ({ ...DETAILS[id], id, status: APP_STATUS[id] }));

/** Live and coming-soon apps, in catalogue order. */
export function publicApps(): readonly CatalogueApp[] {
  return PUBLIC_APPS;
}

/** Apps people can open today. */
export function liveApps(): readonly CatalogueApp[] {
  return PUBLIC_APPS.filter((app) => app.status === "live");
}

/** Apps announced as coming soon. */
export function comingSoonApps(): readonly CatalogueApp[] {
  return PUBLIC_APPS.filter((app) => app.status === "soon");
}

/** Live and coming-soon apps of one category. */
export function appsInCategory(
  category: AppCategoryId
): readonly CatalogueApp[] {
  return PUBLIC_APPS.filter((app) => app.category === category);
}

/** One live or coming-soon app. A hidden or unknown id gives `undefined`. */
export function appById(id: string): CatalogueApp | undefined {
  return PUBLIC_APPS.find((app) => app.id === id);
}
