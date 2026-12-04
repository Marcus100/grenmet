// Parity between the shared app catalogue and the API's notify-me list (#2475).
// The API accepts a notify-me sign-up only for ids the catalogue marks "soon", so
// the Python map must hold exactly those ids with the same display names.
// An id may move from soon to live (#2495): it then leaves the soon map and joins
// LAUNCHED_APPS, which must hold its catalogue name and public URL.
// Read as text on purpose: this test needs no build and no dependency.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(`${repo}${path}`, "utf8");

const STATUS_TS = "packages/ui/src/lib/app-status.ts";
const CATALOGUE_TS = "packages/ui/src/lib/app-catalogue.ts";
const WAITLIST_PY = "apps/api/fastapi/src/subscriptions/app_waitlist.py";

// `  id: "soon",` lines in the APP_STATUS map.
const STATUS_LINE = /^\s+"?([a-z0-9-]+)"?: "(live|soon|hidden)",$/gmu;
// `  id: {` ... `name: "..."` blocks in the catalogue DETAILS map.
const DETAILS_BLOCK = /^ {2}"?([a-z0-9-]+)"?: \{$(.*?)^ {2}\},?$/gmsu;
const NAME_FIELD = /name: "([^"]+)"/u;
// `    "id": "Name",` lines inside COMING_SOON_APP_NAMES in the Python module.
const PY_MAP_HEADER = "COMING_SOON_APP_NAMES: dict[str, str] = {";
const PY_ENTRY = /^\s+"([a-z0-9-]+)": "([^"]+)",$/gmu;
// `    "id": LaunchedApp(name="Name", url="https://..."),` inside LAUNCHED_APPS.
const PY_LAUNCHED_HEADER = "LAUNCHED_APPS: dict[str, LaunchedApp] = {";
// Written multi-line too: ruff wraps a long entry over several lines.
const PY_LAUNCHED_ENTRY =
  /^\s+"([a-z0-9-]+)": LaunchedApp\(\s*name="([^"]+)",\s*url="([^"]+)",?\s*\),/gmu;
const PY_ENTRY_LINE = /^\s+"[a-z0-9-]+": /gmu;
const URL_FIELD = /url: "([^"]+)"/u;

const parseStatuses = (text) =>
  new Map([...text.matchAll(STATUS_LINE)].map((m) => [m[1], m[2]]));

const parseNames = (text) => {
  const names = new Map();
  for (const m of text.matchAll(DETAILS_BLOCK)) {
    const name = NAME_FIELD.exec(m[2]);
    if (name) names.set(m[1], name[1]);
  }
  return names;
};

const pythonBody = (text, header) => {
  const start = text.indexOf(header);
  assert.ok(start >= 0, `${header} not found in app_waitlist.py`);
  const lineEnd = text.indexOf("\n", start);
  // An empty map is written on one line (`= {}`), so it has no closing line.
  if (text.slice(start, lineEnd).endsWith("{}")) return "";
  return text.slice(start, text.indexOf("\n}", start));
};

const parsePythonMap = (text) =>
  new Map(
    [...pythonBody(text, PY_MAP_HEADER).matchAll(PY_ENTRY)].map((m) => [
      m[1],
      m[2],
    ])
  );

const parseLaunched = (text) =>
  new Map(
    [...pythonBody(text, PY_LAUNCHED_HEADER).matchAll(PY_LAUNCHED_ENTRY)].map(
      (m) => [m[1], { name: m[2], url: m[3] }]
    )
  );

// Non-vacuous: every `LaunchedApp(` in the map body must parse to an entry, so a
// wrapped or reformatted entry cannot silently vanish from the check.
const countLaunchedCalls = (text) =>
  (pythonBody(text, PY_LAUNCHED_HEADER).match(/LaunchedApp\(/gu) ?? []).length;
const countSoonLines = (text) =>
  (pythonBody(text, PY_MAP_HEADER).match(PY_ENTRY_LINE) ?? []).length;

const parseUrls = (text) => {
  const urls = new Map();
  for (const m of text.matchAll(DETAILS_BLOCK)) {
    const url = URL_FIELD.exec(m[2]);
    if (url) urls.set(m[1], url[1]);
  }
  return urls;
};

const soonIds = () => {
  const statuses = parseStatuses(read(STATUS_TS));
  return {
    statuses,
    soon: [...statuses].filter(([, s]) => s === "soon").map(([id]) => id),
  };
};

test("the catalogue parsers see every entry", () => {
  // Guards the regexes: a silent parse failure would make the parity check vacuous.
  const { statuses, soon } = soonIds();
  const names = parseNames(read(CATALOGUE_TS));
  assert.ok(statuses.size > 30, `only ${statuses.size} statuses parsed`);
  assert.ok(soon.length > 0, "no soon ids parsed");
  for (const id of soon)
    assert.ok(names.has(id), `no catalogue name for ${id}`);
});

test("the API's notify-me ids are exactly the catalogue's soon ids", () => {
  const { soon } = soonIds();
  const apiIds = [...parsePythonMap(read(WAITLIST_PY)).keys()];
  assert.deepEqual([...apiIds].sort(), [...soon].sort());
});

test("the API's notify-me names match the catalogue's names", () => {
  const names = parseNames(read(CATALOGUE_TS));
  const api = parsePythonMap(read(WAITLIST_PY));
  for (const [id, name] of api)
    assert.equal(name, names.get(id), `name drift for ${id}`);
});

test("a launched app is live in the catalogue, with its name and URL", () => {
  const statuses = parseStatuses(read(STATUS_TS));
  const names = parseNames(read(CATALOGUE_TS));
  const urls = parseUrls(read(CATALOGUE_TS));
  const soon = parsePythonMap(read(WAITLIST_PY));
  const launched = parseLaunched(read(WAITLIST_PY));
  for (const [id, app] of launched) {
    assert.equal(statuses.get(id), "live", `${id} is launched but not live`);
    assert.ok(!soon.has(id), `${id} is both soon and launched`);
    assert.equal(app.name, names.get(id), `launched name drift for ${id}`);
    assert.equal(app.url, urls.get(id), `launched URL drift for ${id}`);
  }
});

test("the launched map parses every entry it holds", () => {
  const text = read(WAITLIST_PY);
  const launched = parseLaunched(text);
  assert.equal(countLaunchedCalls(text), launched.size);
  // The soon map must parse fully too, or the drift check above is vacuous.
  assert.equal(countSoonLines(text), parsePythonMap(text).size);
  assert.ok(parsePythonMap(text).size > 0, "no soon ids parsed");
});

test("every soon id is in the catalogue with a name and a status", () => {
  const statuses = parseStatuses(read(STATUS_TS));
  const names = parseNames(read(CATALOGUE_TS));
  for (const id of parsePythonMap(read(WAITLIST_PY)).keys()) {
    assert.equal(
      statuses.get(id),
      "soon",
      `${id} is not soon in the catalogue`
    );
    assert.ok(names.has(id), `no catalogue entry for soon id ${id}`);
  }
});

test("a wrapped launched entry parses and is counted", () => {
  // The real map is empty today, so exercise the wrapped form on a fixture.
  const fixture = [
    "LAUNCHED_APPS: dict[str, LaunchedApp] = {",
    '    "events": LaunchedApp(',
    '        name="Events",',
    '        url="https://events.barrels.gd",',
    "    ),",
    "}",
  ].join("\n");
  const launched = parseLaunched(fixture);
  assert.deepEqual(launched.get("events"), {
    name: "Events",
    url: "https://events.barrels.gd",
  });
  assert.equal(countLaunchedCalls(fixture), launched.size);
});

// ---------------------------------------------------------------------------
// One catalogue (ADR-0072 decision 4). The catalogue entry of each listed app
// carries its audiences, install kind, registry key (`authKey`) and publisher.
// The checks below are pure over text so a fixture can prove they fail.
// ---------------------------------------------------------------------------

const REGISTRY_PY = "apps/api/fastapi/src/auth/apps.py";
const AUDIENCES = ["personal", "business", "staff"];
const INSTALLS = ["open", "pwa"];

// Self-service registry apps that have no catalogue entry, on purpose. Each is
// a launcher or staff tool that the owner does not list in the store. Adding a
// catalogue entry for one of them must remove it from this set (checked below).
export const UNLISTED_SELF_SERVICE = new Set(["cms", "gmsdash", "mbia"]);

// `  id: {` blocks of the catalogue DETAILS map, with their body text.
const ENTRY_BODY = /^ {2}"?([a-z0-9-]+)"?: \{$(.*?)^ {2}\},?$/gmsu;
const AUDIENCES_FIELD = /audiences: \[([^\]]*)\]/u;
const QUOTED = /"([^"]+)"/gu;
const KEY_FIELD = /\bkey="([a-z-]+)"/u;
const SCOPE_FIELD = /scope="(app|staff)"/u;
const REGISTRY_SITE = /^\s+\(\n\s+"([a-z-]+)",\n\s+"[^"\n]*",/gmu;

export function parseDetails(text) {
  const details = new Map();
  for (const m of text.matchAll(ENTRY_BODY)) {
    const body = m[2];
    const field = (name) =>
      new RegExp(`${name}: "([^"]+)"`, "u").exec(body)?.[1];
    const audiences = AUDIENCES_FIELD.exec(body);
    details.set(m[1], {
      audiences: audiences
        ? [...audiences[1].matchAll(QUOTED)].map((a) => a[1])
        : undefined,
      authKey: field("authKey"),
      install: field("install"),
      publisher: field("publisher"),
    });
  }
  return details;
}

// Registry keys of src/auth/apps.py, with their scope ("app" or "staff").
// Keyed AppDefinition(...) constructions carry `key="..."`; the registry's
// `sites` tuple lists the rest, which are all self-service.
export function parseRegistryKeys(text) {
  const keys = new Map();
  for (const segment of text.split("AppDefinition(").slice(1)) {
    const key = KEY_FIELD.exec(segment);
    if (!key) continue;
    const scope = SCOPE_FIELD.exec(segment);
    keys.set(key[1], scope ? scope[1] : "app");
  }
  for (const m of text.matchAll(REGISTRY_SITE)) {
    keys.set(m[1], "app");
  }
  return keys;
}

/**
 * Every mismatch between the catalogue, the registry, the notify-me map and
 * the PWA manifests. An empty list means they agree.
 */
export function parityProblems({
  statusTs,
  catalogueTs,
  registryPy,
  waitlistPy,
  hasPwaManifest,
  unlisted = UNLISTED_SELF_SERVICE,
}) {
  const problems = [];
  const statuses = parseStatuses(statusTs);
  const details = parseDetails(catalogueTs);
  const registry = parseRegistryKeys(registryPy);
  const notifyIds = new Set(parsePythonMap(waitlistPy).keys());
  const linked = new Map(); // authKey -> catalogue id

  for (const [id, entry] of details) {
    const status = statuses.get(id);
    if (status !== "live" && status !== "soon") {
      problems.push(`${id} has a catalogue entry but is not live or soon`);
    }
    if (!entry.audiences || entry.audiences.length === 0) {
      problems.push(`${id} has no audiences`);
    } else {
      const bad = entry.audiences.filter((a) => !AUDIENCES.includes(a));
      const unique = new Set(entry.audiences).size === entry.audiences.length;
      if (bad.length > 0 || !unique) {
        problems.push(
          `${id} audiences must be a set of ${AUDIENCES.join(", ")}`
        );
      }
    }
    if (!INSTALLS.includes(entry.install)) {
      problems.push(`${id} install must be open or pwa`);
    }
    if (entry.publisher !== "barrels") {
      problems.push(`${id} publisher must be barrels`);
    }
    if (entry.authKey !== undefined) {
      if (!registry.has(entry.authKey)) {
        problems.push(`${id} authKey "${entry.authKey}" is not a registry key`);
      }
      if (linked.has(entry.authKey)) {
        problems.push(
          `authKey "${entry.authKey}" is used by ${linked.get(entry.authKey)} and ${id}`
        );
      }
      linked.set(entry.authKey, id);
    }
    if (status === "live" && entry.install === "pwa" && !hasPwaManifest(id)) {
      problems.push(`${id} is a live pwa with no web manifest`);
    }
  }

  for (const [key, scope] of registry) {
    if (scope !== "app" || linked.has(key) || unlisted.has(key)) continue;
    problems.push(
      `self-service app ${key} has no catalogue entry and is not in the unlisted set`
    );
  }
  for (const key of unlisted) {
    if (!registry.has(key))
      problems.push(`unlisted ${key} is not a registry key`);
    if (linked.has(key))
      problems.push(`${key} is unlisted but has a catalogue entry`);
  }
  for (const [id, status] of statuses) {
    if (status === "soon" && !notifyIds.has(id)) {
      problems.push(`${id} is coming soon but has no notify list`);
    }
  }
  return problems;
}

const EVENTS_TYPO = /events-typo" is not a registry key/u;
const DOCS_UNLISTED = /self-service app docs has no catalogue entry/u;
const PRINTIX_MANIFEST = /printix is a live pwa with no web manifest/u;
const HR_NO_NOTIFY = /hr is coming soon but has no notify list/u;
const EVENTS_UNLISTED = /events is unlisted but has a catalogue entry/u;

const realParity = () =>
  parityProblems({
    statusTs: read(STATUS_TS),
    catalogueTs: read(CATALOGUE_TS),
    registryPy: read(REGISTRY_PY),
    waitlistPy: read(WAITLIST_PY),
    hasPwaManifest: (id) =>
      existsSync(`${repo}apps/pwa/${id}/public/manifest.webmanifest`),
  });

test("the registry parser sees every self-service and staff app", () => {
  const keys = parseRegistryKeys(read(REGISTRY_PY));
  assert.ok(keys.size >= 14, `only ${keys.size} registry keys parsed`);
  assert.equal(keys.get("events"), "app");
  assert.equal(keys.get("gaa-admin"), "staff");
  assert.equal(keys.get("shopkeeper"), "app");
  assert.equal(keys.get("mbia"), "app");
});

test("the catalogue fields parse on every entry", () => {
  const details = parseDetails(read(CATALOGUE_TS));
  assert.ok(details.size > 30, `only ${details.size} entries parsed`);
  for (const [id, entry] of details) {
    assert.ok(entry.audiences, `${id} has no audiences`);
    assert.ok(entry.install, `${id} has no install`);
    assert.ok(entry.publisher, `${id} has no publisher`);
  }
});

test("the real tree has no catalogue, registry or notify-me mismatch", () => {
  assert.deepEqual(realParity(), []);
});

test("a deliberate mismatch fixture fails the parity check", () => {
  const catalogue = read(CATALOGUE_TS);
  const mismatches = [
    // An authKey that is not a registry key.
    [
      catalogue.replace('authKey: "events"', 'authKey: "events-typo"'),
      EVENTS_TYPO,
    ],
    // A self-service registry app left out of the catalogue and the unlisted set.
    [catalogue.replace('authKey: "docs"', "authKey: undefined"), DOCS_UNLISTED],
    // A pwa that is live but has no web manifest.
    [catalogue, PRINTIX_MANIFEST, () => false],
  ];
  for (const [text, expected, manifest = () => true] of mismatches) {
    const problems = parityProblems({
      statusTs: read(STATUS_TS),
      catalogueTs: text,
      registryPy: read(REGISTRY_PY),
      waitlistPy: read(WAITLIST_PY),
      hasPwaManifest: manifest,
    });
    assert.ok(
      problems.some((p) => expected.test(p)),
      `expected ${expected} in ${JSON.stringify(problems)}`
    );
  }
});

test("a coming-soon app without a notify list fails the parity check", () => {
  const waitlist = read(WAITLIST_PY).replace('    "hr": "HR",\n', "");
  const problems = parityProblems({
    statusTs: read(STATUS_TS),
    catalogueTs: read(CATALOGUE_TS),
    registryPy: read(REGISTRY_PY),
    waitlistPy: waitlist,
    hasPwaManifest: () => true,
  });
  assert.ok(problems.some((p) => HR_NO_NOTIFY.test(p)));
});

test("an unlisted self-service app that gains a catalogue entry fails", () => {
  const problems = parityProblems({
    statusTs: read(STATUS_TS),
    catalogueTs: read(CATALOGUE_TS),
    registryPy: read(REGISTRY_PY),
    waitlistPy: read(WAITLIST_PY),
    hasPwaManifest: () => true,
    unlisted: new Set(["cms", "gmsdash", "mbia", "events"]),
  });
  assert.ok(problems.some((p) => EVENTS_UNLISTED.test(p)));
});
