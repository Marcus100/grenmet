import assert from "node:assert/strict";
import { test } from "node:test";
import { withCspReporting } from "./csp-report-headers.mjs";

const DSN = "https://examplekey@sentry.example.test/42";
const REPORT_URI =
  "report-uri https://sentry.example.test/api/42/security/?sentry_key=examplekey";
const BASE = [
  "/*",
  "  X-Frame-Options: DENY",
  "  Content-Security-Policy-Report-Only: default-src 'self'; object-src 'none'",
  "",
].join("\n");

test("no DSN leaves the headers as they are", () => {
  assert.equal(withCspReporting(BASE, {}), BASE);
});

test("a DSN adds report-uri, report-to and Reporting-Endpoints", () => {
  const lines = withCspReporting(BASE, { dsn: DSN }).split("\n");
  const policy = lines.find((l) => l.includes("Content-Security-Policy"));
  assert.ok(policy?.includes(`; ${REPORT_URI}; report-to csp-endpoint`));
  assert.ok(
    policy?.startsWith(
      "  Content-Security-Policy-Report-Only: default-src 'self'; object-src 'none'"
    )
  );
  assert.ok(
    lines.some((l) =>
      l.startsWith(
        '  Reporting-Endpoints: csp-endpoint="https://sentry.example.test/'
      )
    )
  );
  assert.ok(lines.includes("  X-Frame-Options: DENY"));
});

test("it is idempotent", () => {
  const once = withCspReporting(BASE, { dsn: DSN });
  assert.equal(withCspReporting(once, { dsn: DSN }), once);
});

test("a bad DSN or a missing policy fails loudly", () => {
  assert.throws(() => withCspReporting(BASE, { dsn: "not a dsn" }));
  assert.throws(() =>
    withCspReporting("/*\n  X-Frame-Options: DENY\n", { dsn: DSN })
  );
});
