/* biome-ignore-all lint/performance/useTopLevelRegex: Parser regexes run once per test file. */
// Parity between the shared app catalogue and the API's notify-me list (#2475).
// The API accepts a notify-me sign-up only for ids the catalogue marks "soon", so
// the Python map must hold exactly those ids with the same display names.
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
const parseStatuses = (text) =>
  new Map(
    [...text.matchAll(/^\s+"?([a-z0-9-]+)"?: "(live|soon|hidden)",$/gmu)].map(
      (m) => [m[1], m[2]]
    )
  );

// `  id: {` ... `name: "..."` blocks in the catalogue DETAILS map.
const parseNames = (text) => {
  const names = new Map();
  const block = /^ {2}"?([a-z0-9-]+)"?: \{$(.*?)^ {2}\},?$/gmsu;
  for (const m of text.matchAll(block)) {
    const name = /name: "([^"]+)"/u.exec(m[2]);
    if (name) names.set(m[1], name[1]);
  }
  return names;
};

// `    "id": "Name",` lines inside COMING_SOON_APP_NAMES in the Python module.
const parsePythonMap = (text) => {
  const start = text.indexOf("COMING_SOON_APP_NAMES: dict[str, str] = {");
  assert.ok(start >= 0, "COMING_SOON_APP_NAMES not found in app_waitlist.py");
  const end = text.indexOf("\n}", start);
  const body = text.slice(start, end);
  return new Map(
    [...body.matchAll(/^\s+"([a-z0-9-]+)": "([^"]+)",$/gmu)].map((m) => [
      m[1],
      m[2],
    ])
  );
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
