import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { withCspReporting } from "../../../scripts/ops/csp-report-headers.mjs";

const build = readFileSync(new URL("./build.mjs", import.meta.url), "utf8");
const vercel = JSON.parse(
  readFileSync(new URL("./vercel.json", import.meta.url), "utf8")
);

test("build.mjs sends _headers through the CSP report helper (#2901)", () => {
  assert.ok(build.includes("withCspReporting(headerRules.join"));
  assert.ok(build.includes("cspReportingFromEnv()"));
});

test("the barrels policy gains the report address with a DSN", () => {
  const csp = vercel.headers[0].headers.find(
    (header) => header.key === "Content-Security-Policy"
  );
  const text = withCspReporting(
    `/*\n  Content-Security-Policy: ${csp.value}\n`,
    {
      dsn: "https://examplekey@sentry.example.test/42",
    }
  );
  const policy = text
    .split("\n")
    .find((line) => line.startsWith("  Content-Security-Policy:"));
  assert.ok(policy?.startsWith(`  Content-Security-Policy: ${csp.value}`));
  assert.ok(
    policy?.includes(
      "; report-uri https://sentry.example.test/api/42/security/"
    )
  );
  assert.ok(policy?.endsWith("; report-to csp-endpoint"));
});
