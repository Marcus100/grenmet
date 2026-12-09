// The fixed list of app slugs a post or entry may name. A slug outside this
// list fails the build (`post-schema.ts`). Public Barrels products only.
// Imported by `content-collections.ts`, so keep it free of `@/` aliases.

export const APP_LABELS = {
  account: "Account",
  admin: "Admin console",
  api: "API",
  babydoll: "Babydoll",
  barrels: "barrels.gd",
  bookings: "Bookings",
  commit: "Commit",
  events: "Events",
  gms: "GMS",
} as const;

export type AppSlug = keyof typeof APP_LABELS;

export const APPS = Object.keys(APP_LABELS) as [AppSlug, ...AppSlug[]];

export function appLabel(slug: AppSlug): string {
  return APP_LABELS[slug];
}

export const AVAILABILITY_LABELS = {
  live: "Live",
  preview: "Preview",
  "coming-soon": "Coming soon",
} as const;

export type Availability = keyof typeof AVAILABILITY_LABELS;
