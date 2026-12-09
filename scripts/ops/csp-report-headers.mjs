// CSP violation reports for the static Cloudflare Pages sites (barrels.gd,
// Commit, Babydoll; #2901). Those sites run no Sentry SDK and send no
// personal data: the only addition is the report address on the CSP headers
// the browser already enforces or reports. The address comes from the same
// DSN the Next.js apps use (`NEXT_PUBLIC_SENTRY_DSN`) through the shared
// `sentryReporting` in packages/ui (Node 24 reads the TypeScript directly).

import { sentryReporting } from "../../packages/ui/src/lib/content-security-policy.ts";

const CSP_LINE = /^(\s*)(Content-Security-Policy(?:-Report-Only)?): (.*)$/u;
const REPORTING_ENDPOINTS = "Reporting-Endpoints:";

/**
 * Adds `report-uri`, `report-to` and a `Reporting-Endpoints` header to a
 * Pages `_headers` text. Without a DSN the text is returned unchanged; a DSN
 * that is set but not usable throws, so a bad build variable fails the build
 * instead of silently dropping reports. Running it twice changes nothing more.
 */
export function withCspReporting(headersText, { dsn, environment } = {}) {
  if (!dsn) {
    return headersText;
  }
  const reporting = sentryReporting(dsn, environment);
  if (!reporting) {
    throw new Error("NEXT_PUBLIC_SENTRY_DSN is set but is not a valid DSN");
  }
  let sawPolicy = false;
  const out = [];
  for (const line of headersText.split("\n")) {
    const match = CSP_LINE.exec(line);
    if (!match) {
      if (!line.trimStart().startsWith(REPORTING_ENDPOINTS)) {
        out.push(line);
      }
      continue;
    }
    sawPolicy = true;
    const [, indent, name, value] = match;
    const policy = value
      .split(";")
      .map((part) => part.trim())
      .filter(
        (part) =>
          part !== "" &&
          !part.startsWith("report-uri ") &&
          !part.startsWith("report-to ")
      );
    policy.push(`report-uri ${reporting.reportUrl}`, "report-to csp-endpoint");
    out.push(`${indent}${name}: ${policy.join("; ")}`);
    out.push(
      `${indent}${REPORTING_ENDPOINTS} csp-endpoint="${reporting.reportUrl}"`
    );
  }
  if (!sawPolicy) {
    throw new Error(
      "_headers has no Content-Security-Policy line to report from"
    );
  }
  return out.join("\n");
}

/** The process environment; static-site build scripts read it through here. */
export function buildEnvironment() {
  return process.env;
}

/** `{ dsn, environment }` for `withCspReporting`, from the build variables. */
export function cspReportingFromEnv(env = buildEnvironment()) {
  return {
    dsn: env.NEXT_PUBLIC_SENTRY_DSN,
    environment: env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
  };
}
