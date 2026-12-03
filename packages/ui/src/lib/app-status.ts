/**
 * The owner's choice of 3 Dec 2026 for the Barrels apps (#2475): "live"
 * (shown) or "soon" (shown as coming soon).
 *
 * An id that is not in this map is not listed: every selector and the
 * launcher treat it the same as "hidden". Apps the owner chose not to list
 * are simply absent, because the repository is public and an id can itself
 * give away a plan. The only "hidden" entries are keys the launcher already
 * has (`./app-launcher`), kept so it is plain why they get no public tile.
 * Never add an id here just to hide it.
 *
 * Ids and statuses only: this file ships to the browser with the launcher.
 * Details of the apps that may be listed live in `./app-catalogue`.
 */

export type AppStatus = "live" | "soon" | "hidden";

export const APP_STATUS = {
  events: "live",
  printix: "live",
  bookings: "live",
  babydoll: "live",
  automotive: "soon",
  "shop-keeper": "soon",
  salesbus: "soon",
  "barrels-shop": "soon",
  homegrown: "soon",
  delivery: "soon",
  "barrels-business": "soon",
  weather: "live",
  "alert-hub": "live",
  "public-guides": "live",
  "model-dashboard": "soon",
  "met-phone-app": "soon",
  "evidence-library": "soon",
  surface: "soon",
  wis2box: "soon",
  mbia: "hidden",
  "gaa-admin": "hidden",
  hr: "soon",
  jobs: "soon",
  education: "soon",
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
} as const satisfies Record<string, AppStatus>;

export type AppId = keyof typeof APP_STATUS;

/** Ids whose status is not "hidden": the only ones that may carry details. */
export type PublicAppId = {
  [Id in AppId]: (typeof APP_STATUS)[Id] extends "hidden" ? never : Id;
}[AppId];

export function isAppId(id: string): id is AppId {
  return Object.hasOwn(APP_STATUS, id);
}

/** The status of an id. `undefined` (not in the map) means not listed. */
export function appStatus(id: string): AppStatus | undefined {
  return isAppId(id) ? APP_STATUS[id] : undefined;
}
