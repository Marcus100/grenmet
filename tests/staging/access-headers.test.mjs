import assert from "node:assert/strict";
import { test } from "node:test";
import { accessHeadersFor } from "./access-headers.ts";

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
