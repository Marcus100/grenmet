/**
 * The owner's choice of 3 Dec 2026 for every Barrels app id (#2475): "live"
 * (shown), "soon" (shown as coming soon) or "hidden" (never listed).
 *
 * Ids and statuses only, on purpose. This file ships to the browser with the
 * app launcher and the repository is public, so a hidden app has no name,
 * summary or category here or anywhere else. Details of the apps that may be
 * listed live in `./app-catalogue`.
 */

export type AppStatus = "live" | "soon" | "hidden";

export const APP_STATUS = {
  events: "live",
  printix: "live",
  "event-weather": "hidden",
  bookings: "live",
  babydoll: "live",
  automotive: "soon",
  taxi: "hidden",
  "shop-keeper": "soon",
  salesbus: "soon",
  "barrels-shop": "soon",
  homegrown: "soon",
  delivery: "soon",
  "weather-retail": "hidden",
  "cost-of-living": "hidden",
  "pay-invoice": "hidden",
  "barrels-business": "soon",
  "digital-address": "hidden",
  weather: "live",
  "alert-hub": "live",
  "public-guides": "live",
  "model-dashboard": "soon",
  "content-editor": "hidden",
  "met-phone-app": "soon",
  "evidence-library": "soon",
  surface: "soon",
  wis2box: "soon",
  "marine-planner": "hidden",
  "water-intelligence": "hidden",
  mbia: "hidden",
  "gaa-admin": "hidden",
  "staff-bus": "hidden",
  janitor: "hidden",
  "it-desk": "hidden",
  "quality-docs": "hidden",
  "airport-parking": "hidden",
  "flyer-rewards": "hidden",
  "gaa-website": "hidden",
  bus: "hidden",
  park: "hidden",
  hr: "soon",
  jobs: "soon",
  education: "soon",
  academy: "hidden",
  knowledge: "soon",
  account: "live",
  "daily-home": "soon",
  passport: "soon",
  community: "soon",
  signal: "live",
  elections: "live",
  streaming: "soon",
  health: "soon",
  "barrels-home": "live",
  commit: "live",
  "barrels-admin": "hidden",
  subscriptions: "soon",
  docs: "live",
  "status-page": "hidden",
  "gdb-website": "hidden",
  "gdb-app": "hidden",
} as const satisfies Record<string, AppStatus>;

export type AppId = keyof typeof APP_STATUS;

/** Ids whose status is not "hidden": the only ones that may carry details. */
export type PublicAppId = {
  [Id in AppId]: (typeof APP_STATUS)[Id] extends "hidden" ? never : Id;
}[AppId];

export function isAppId(id: string): id is AppId {
  return Object.hasOwn(APP_STATUS, id);
}

/** The status of an id, or `undefined` when the id is not a known app. */
export function appStatus(id: string): AppStatus | undefined {
  return isAppId(id) ? APP_STATUS[id] : undefined;
}
