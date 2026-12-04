// Parity between the shared app catalogue and the API's notify-me list (#2475).
// The API accepts a notify-me sign-up only for ids the catalogue marks "soon", so
// the Python map must hold exactly those ids with the same display names.
// An id may move from soon to live (#2495): it then leaves the soon map and joins
// LAUNCHED_APPS, which must hold its catalogue name and public URL.
// Read as text on purpose: this test needs no build and no dependency.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
