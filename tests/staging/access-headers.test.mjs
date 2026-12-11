import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { accessHeadersFor, EVENTS_ACCESS_USE } from "./access-headers.ts";

const DOMAIN = "staging.example.test";
const CREDENTIALS = {
  clientId: "access-test-client-id-01",
  clientSecret: "access-test-client-secret-01",
};
const EXPECTED = {
  "CF-Access-Client-Id": CREDENTIALS.clientId,
  "CF-Access-Client-Secret": CREDENTIALS.clientSecret,
};

test("the Events origin gets both headers", () => {
  assert.deepEqual(
    accessHeadersFor(
      `https://events.${DOMAIN}/tickets?x=1`,
      DOMAIN,
      CREDENTIALS
    ),
    EXPECTED
  );
});

test("other hosts, including the API and look-alike hosts, get none", () => {
  for (const url of [
    `https://api.${DOMAIN}/api/v1/health`,
    `https://auth.${DOMAIN}/`,
    `https://events.${DOMAIN}.evil.example.test/`,
    `https://evil-events.${DOMAIN}/`,
    `http://events.${DOMAIN}/`,
    `https://events.${DOMAIN}:8443/`,
    "not a url",
  ]) {
    assert.equal(accessHeadersFor(url, DOMAIN, CREDENTIALS), null, url);
  }
});

test("nothing is sent when either credential is unset or empty", () => {
  const url = `https://events.${DOMAIN}/`;
  assert.equal(accessHeadersFor(url, DOMAIN, undefined), null);
  assert.equal(
    accessHeadersFor(url, DOMAIN, {
      clientId: "",
      clientSecret: CREDENTIALS.clientSecret,
    }),
    null
  );
  assert.equal(
    accessHeadersFor(url, DOMAIN, {
      clientId: CREDENTIALS.clientId,
      clientSecret: "",
    }),
    null
  );
});

test("the Events journey records no trace, screenshot or video", () => {
  assert.equal(EVENTS_ACCESS_USE.eventsAccess, true);
  assert.equal(EVENTS_ACCESS_USE.trace, "off");
  assert.equal(EVENTS_ACCESS_USE.screenshot, "off");
  assert.equal(EVENTS_ACCESS_USE.video, "off");
});

test("only the Events spec opts in to the token, at file level before its first test", () => {
  const source = readFileSync(
    new URL("./events.spec.ts", import.meta.url),
    "utf8"
  );
  const use = source.indexOf("test.use(EVENTS_ACCESS_USE)");
  assert.ok(use >= 0, "the Events spec sets the options");
  assert.ok(
    use < source.indexOf('test.describe("Barrels Events"'),
    "set before the describe"
  );
  for (const name of ["products.spec.ts", "public.spec.ts", "sites.spec.ts"]) {
    const other = readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
    assert.equal(other.includes("EVENTS_ACCESS_USE"), false, name);
  }
});
