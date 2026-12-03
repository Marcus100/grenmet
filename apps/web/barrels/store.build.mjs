// The barrels.gd store (#2475), rendered at build time from the one shared app
// catalogue in packages/ui. Nothing here ships to the browser: build.mjs
// writes the HTML into the home page.
//
// The catalogue is TypeScript. Node 24 strips the types (the same
// `stripTypeScriptTypes` build.mjs already uses for the analytics modules), so
// the catalogue stays the single source and no package or generated copy is
// needed. app-status.ts is inlined in place of its import, because a module
// loaded from a data: URL cannot resolve a relative import.
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const library = new URL("../../../packages/ui/src/lib/", import.meta.url);
const source = (name) => readFileSync(new URL(name, library), "utf8");
const STATUS_IMPORT = /import\s*\{[^}]*\}\s*from\s*"\.\/app-status";/u;

export async function loadCatalogue() {
  const catalogueSource = source("app-catalogue.ts");
  if (!STATUS_IMPORT.test(catalogueSource))
    throw new Error("app-catalogue.ts no longer imports ./app-status");
  const combined = stripTypeScriptTypes(
    catalogueSource.replace(STATUS_IMPORT, source("app-status.ts"))
  );
  const module = await import(
    `data:text/javascript,${encodeURIComponent(combined)}`
  );
  return {
    apps: module.publicApps(),
    categories: module.APP_CATEGORIES,
    status: module.APP_STATUS,
  };
}

// Tile colours: the launcher's semantic colour per app (`launcherAppMeta` in
// app-launcher.ts, which imports React icons and cannot be loaded here), read
// from its source and mapped onto the Barrels lane tokens in style.css.
// Any app the launcher does not know gets the neutral tile.
const LAUNCHER_COLOUR =
  /^ {2}(?:"([\w-]+)"|([\w-]+)): \{\s*colour: "bg-([\w-]+)/gmu;
const TILE_FOR_COLOUR = {
  primary: "blue",
  info: "blue",
  success: "green",
  destructive: "red",
  warning: "ink",
};
export function launcherTiles() {
  const tiles = {};
  for (const [, quoted, bare, colour] of source("app-launcher.ts").matchAll(
    LAUNCHER_COLOUR
  ))
    tiles[quoted ?? bare] = TILE_FOR_COLOUR[colour] ?? "mist";
  return tiles;
}

// Simple line glyphs (24 by 24, stroked with currentColor), one per category
// with a few per-app ones. Plain shapes, no emoji and no icon package.
const GLYPHS = {
  ticket:
    '<path d="M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4z"/><path d="M14 7v10"/>',
  calendar:
    '<rect height="15" rx="2" width="16" x="4" y="5"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  bag: '<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  cloud:
    '<path d="M7 18h10a4 4 0 0 0 0-8 6 6 0 0 0-11.5 1.5A3.5 3.5 0 0 0 7 18z"/>',
  plane: '<path d="M3 14l18-6-6 13-3-6z"/>',
  people:
    '<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 5a3 3 0 0 1 0 6M18 14a6 6 0 0 1 3 6"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  news: '<rect height="16" rx="2" width="16" x="4" y="4"/><path d="M8 9h8M8 13h8M8 17h5"/>',
  health: '<path d="M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z"/>',
  bars: '<path d="M8 6h8M5 12h14M8 18h8"/>',
  briefcase:
    '<rect height="12" rx="2" width="18" x="3" y="8"/><path d="M9 8V5h6v3"/>',
  scan: '<path d="M4 9V5h4M16 5h4v4M20 15v4h-4M8 19H4v-4M4 12h16"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>',
  book: '<path d="M5 4h10a4 4 0 0 1 4 4v12H9a4 4 0 0 1-4-4z"/><path d="M9 20V8"/>',
};
const CATEGORY_GLYPH = {
  events: "ticket",
  bookings: "calendar",
  commerce: "bag",
  weather: "cloud",
  airport: "plane",
  people: "people",
  account: "person",
  news: "news",
  health: "health",
  barrels: "bars",
  clients: "briefcase",
};
const APP_GLYPH = { printix: "scan", "alert-hub": "alert", docs: "book" };

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const ESCAPABLE = /[&<>"]/gu;
const escapeHtml = (text) => String(text).replace(ESCAPABLE, (c) => ESCAPES[c]);

// The store is barrels.gd itself, so its own catalogue entry is not listed.
export const SELF_ID = "barrels-home";
// The featured card (owner-approved layout C): its headline is store copy, the
// rest comes from the catalogue.
export const FEATURED = {
  id: "weather",
  headline: "Know before you step outside",
};
export const EMPTY_MESSAGE = "Nothing here yet";
// Notify me (#2475, #2495). Without JavaScript the link takes people to the
// newsletter sign-up on this page. With JavaScript forms.mjs opens the inline
// Notify me form on the card instead; the link is the no-JS fallback only.
export const NOTIFY_HREF = "#newsletter";

/** Fail the build on a catalogue the store cannot show honestly. */
export function assertStoreCatalogue({ apps }) {
  const listed = apps.filter((app) => app.id !== SELF_ID);
  if (!listed.some((app) => app.status === "live"))
    throw new Error("The app catalogue has no live apps for the store");
  if (!listed.some((app) => app.id === FEATURED.id && app.url))
    throw new Error(`The featured app ${FEATURED.id} is missing or has no url`);
  for (const app of apps)
    if (app.url && !app.url.startsWith("https://"))
      throw new Error(`${app.id} url is not https: ${app.url}`);
}

const tile = (app, tiles) =>
  `<span aria-hidden="true" class="app-tile app-tile-${tiles[app.id] ?? "neutral"}"><svg focusable="false" viewBox="0 0 24 24">${
    GLYPHS[APP_GLYPH[app.id] ?? CATEGORY_GLYPH[app.category] ?? "bars"]
  }</svg></span>`;
const summary = (app) =>
  app.summary ? `<p>${escapeHtml(app.summary)}</p>` : "";
const searchText = (app, label) =>
  escapeHtml(`${app.name} ${app.summary ?? ""} ${label}`.toLowerCase());

const liveRow = (app, label, tiles) => {
  const verb = app.kind === "pwa" ? "Get" : "Open";
  return `<li class="app-row" data-app-id="${escapeHtml(app.id)}" data-search="${searchText(app, label)}">
${tile(app, tiles)}
<div class="app-text"><h4>${escapeHtml(app.name)}</h4>${summary(app)}</div>
${
  // A live app whose address the catalogue does not give gets no button
  // rather than a guessed link.
  app.url
    ? `<a class="button-link app-action" href="${escapeHtml(app.url)}">${verb}<span class="visually-hidden"> ${escapeHtml(app.name)}</span></a>`
    : ""
}
</li>`;
};
// Notify me (#2495). The card's link opens the inline form (forms.mjs), which
// posts the address in the JSON body only, never in a URL. Its status line is
// the live region for the result. Without a Turnstile site key (notify false)
// there is no form, only the link to the newsletter: the API would refuse every
// attempt, so the card must not look like it can take one.
const notifyForm = (
  id,
  name
) => `<form class="notify-form" data-notify-form="${id}" hidden id="notify-${id}" novalidate>
<div class="field">
<label for="notify-${id}-email">Email address</label>
<input autocomplete="email" aria-describedby="notify-${id}-note" data-validate id="notify-${id}-email" maxlength="254" name="email" required type="email">
<p class="error" hidden id="notify-${id}-email-error"></p>
</div>
<p class="form-note" id="notify-${id}-note">We send a confirmation link first. Every email we send has an unsubscribe link.</p>
<div class="form-actions">
<button type="submit">Notify me<span class="visually-hidden"> about ${name}</span></button>
<button class="button-link-quiet" data-notify-close type="button">Close<span class="visually-hidden"> notify form for ${name}</span></button>
</div>
<p aria-live="polite" class="form-status" id="notify-${id}-status" role="status" tabindex="-1"></p>
</form>`;
const soonCard = (app, label, tiles, notify) => {
  const id = escapeHtml(app.id);
  const name = escapeHtml(app.name);
  const link = notify
    ? `<a aria-controls="notify-${id}" aria-expanded="false" class="button-link button-link-quiet" data-notify-open="${id}" href="${NOTIFY_HREF}" id="notify-open-${id}">Notify me<span class="visually-hidden"> about ${name}</span></a>`
    : `<a class="button-link button-link-quiet" href="${NOTIFY_HREF}">Notify me<span class="visually-hidden"> about ${name}</span></a>`;
  return `<li class="soon-card" data-app-id="${id}" data-search="${searchText(app, label)}">
${tile(app, tiles)}
<h4>${name}</h4>${summary(app)}
<p class="status status-soon">Coming soon</p>
${link}${notify ? notifyForm(id, name) : ""}
</li>`;
};

// One group per catalogue category, in catalogue order. A category with no
// apps in this section still shows, with a plain message (owner rule, 3 Dec:
// never hide a section because it is empty).
const groups = (section, apps, categories, render, listClass) =>
  categories
    .map(({ id, label }) => {
      const inGroup = apps.filter((app) => app.category === id);
      const body =
        inGroup.length > 0
          ? `<ul class="${listClass}">${inGroup.map((app) => render(app, label)).join("\n")}</ul>`
          : `<p class="empty">${EMPTY_MESSAGE}</p>`;
      return `<div class="store-group" data-category="${escapeHtml(id)}">
<h3 id="${escapeHtml(`${section}-${id}`)}">${escapeHtml(label)}</h3>
${body}
</div>`;
    })
    .join("\n");

/** The store sections of the home page. `notify` is false when the build has no Turnstile site key. */
export function renderStore(
  { apps, categories },
  tiles,
  { notify = true } = {}
) {
  const listed = apps.filter((app) => app.id !== SELF_ID);
  const live = listed.filter((app) => app.status === "live");
  const soon = listed.filter((app) => app.status === "soon");
  const featured = live.find((app) => app.id === FEATURED.id && app.url);
  const featuredBody = featured
    ? `<article class="featured-card" data-app-id="${escapeHtml(featured.id)}">
${tile(featured, tiles)}
<p class="eyebrow">${escapeHtml(featured.name)}</p>
<h3>${escapeHtml(FEATURED.headline)}</h3>
${summary(featured)}
<p class="actions"><a class="button-link" href="${escapeHtml(featured.url)}">Open ${escapeHtml(featured.name)}</a></p>
</article>`
    : `<p class="empty">${EMPTY_MESSAGE}</p>`;
  const emptyOr = (list, html) =>
    list.length > 0 ? html : `<p class="empty">${EMPTY_MESSAGE}</p>`;
  return `<section aria-labelledby="featured-title" class="section">
<h2 id="featured-title">Featured</h2>
${featuredBody}
</section>
<section aria-labelledby="available-title" class="section" id="available">
<h2 id="available-title">Available now</h2>
<p class="no-match" hidden>No apps match</p>
${emptyOr(
  live,
  groups(
    "available",
    live,
    categories,
    (app, label) => liveRow(app, label, tiles),
    "app-rows"
  )
)}
</section>
<section aria-labelledby="soon-title" class="section" id="coming-soon">
<h2 id="soon-title">Coming soon</h2>
<p class="no-match" hidden>No apps match</p>
<p>Not ready yet. Notify me gets you an email when each app opens.</p>
${emptyOr(
  soon,
  groups(
    "soon",
    soon,
    categories,
    (app, label) => soonCard(app, label, tiles, notify),
    "soon-cards"
  )
)}
</section>`;
}
