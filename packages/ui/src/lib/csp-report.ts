import { sentryReporting } from "./content-security-policy";

/**
 * Same-origin CSP report intake for the nonce apps (#3462, ADR-0037).
 *
 * A violation report names the page it came from (`document-uri`), the page
 * before it (`referrer`), the blocked resource and the script file. On a
 * manage-link page (`/<slug>/booking/<token>`) or a link with a query string
 * those addresses carry bearer secrets, and Sentry must never receive them.
 * The browser posts here instead; this handler keeps a short allow-list of
 * fields, cuts every address to origin plus a path template, and forwards the
 * result to Sentry's security endpoint. It validates and proxies only.
 */

const MAX_BODY_BYTES = 16_384;
const MAX_TEXT = 4000;
const FORWARD_TIMEOUT_MS = 3000;
const SAFE_SEGMENT = /^[a-z][a-z-]{0,29}$/u;
const MAX_KEPT_SEGMENTS = 2;
/** `blocked-uri` values that are keywords, not addresses. */
const KEYWORDS = new Set([
  "inline",
  "eval",
  "self",
  "wasm-eval",
  "trusted-types-policy",
  "trusted-types-sink",
]);
const ACCEPTED_TYPES = [
  "application/csp-report",
  "application/reports+json",
  "application/json",
];

/** Legacy `report-uri` keys, and which of them hold an address. */
const LEGACY_URL_KEYS = [
  "document-uri",
  "referrer",
  "blocked-uri",
  "source-file",
];
const LEGACY_TEXT_KEYS = [
  "violated-directive",
  "effective-directive",
  "original-policy",
  "disposition",
  "status-code",
  "line-number",
  "column-number",
];
/** Reporting API (`report-to`) body keys. */
const MODERN_URL_KEYS = ["documentURL", "referrer", "blockedURL", "sourceFile"];
const MODERN_TEXT_KEYS = [
  "effectiveDirective",
  "originalPolicy",
  "disposition",
  "statusCode",
  "lineNumber",
  "columnNumber",
];

/**
 * An address cut to origin plus a path template: the first two path segments
 * stay only when they are plain lowercase words (`/studio`, `/files`), every
 * other segment becomes `:id`, and anything after them is `/…`. Query string,
 * fragment, credentials and the rest of the path are dropped. Keywords pass
 * through; other schemes (data:, blob:, extensions) keep only the scheme.
 */
export function scrubReportUrl(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const text = value.trim();
  if (text === "" || KEYWORDS.has(text)) {
    return text;
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return "[invalid]";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return url.protocol;
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const kept = segments
    .slice(0, MAX_KEPT_SEGMENTS)
    .map((segment) => (SAFE_SEGMENT.test(segment) ? segment : ":id"));
  const rest = segments.length > MAX_KEPT_SEGMENTS ? ["…"] : [];
  const path = [...kept, ...rest].join("/");
  return `${url.origin}/${path}`;
}

function scalar(value: unknown): string | number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return typeof value === "string" ? value.slice(0, MAX_TEXT) : undefined;
}

function pick(
  source: Record<string, unknown>,
  urlKeys: readonly string[],
  textKeys: readonly string[]
): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const key of urlKeys) {
    const clean = scrubReportUrl(source[key]);
    if (clean !== undefined) {
      out[key] = clean;
    }
  }
  for (const key of textKeys) {
    const clean = scalar(source[key]);
    if (clean !== undefined) {
      out[key] = clean;
    }
  }
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The report with only allow-listed fields and scrubbed addresses, in the
 * same shape it arrived in; null when it is neither a legacy report nor a
 * Reporting API list. `script-sample` / `sample` (page text) is always dropped.
 */
export function scrubCspReport(payload: unknown): unknown {
  if (isRecord(payload) && isRecord(payload["csp-report"])) {
    return {
      "csp-report": pick(
        payload["csp-report"],
        LEGACY_URL_KEYS,
        LEGACY_TEXT_KEYS
      ),
    };
  }
  if (!Array.isArray(payload)) {
    return null;
  }
  const reports = payload
    .filter(isRecord)
    .filter((entry) => entry.type === "csp-violation" && isRecord(entry.body))
    .map((entry) => {
      const url = scrubReportUrl(entry.url);
      return {
        type: "csp-violation",
        ...(url === undefined ? {} : { url }),
        ...(typeof entry.age === "number" ? { age: entry.age } : {}),
        body: pick(
          entry.body as Record<string, unknown>,
          MODERN_URL_KEYS,
          MODERN_TEXT_KEYS
        ),
      };
    });
  return reports.length > 0 ? reports : null;
}

export interface CspReportHandlerOptions {
  /** Raw `NEXT_PUBLIC_SENTRY_DSN`; without a usable one reports are dropped. */
  dsn?: string;
  environment?: string;
  /** Injected in tests. */
  forward?: typeof fetch;
}

const NO_CONTENT = () => new Response(null, { status: 204 });

/**
 * POST handler for `/csp-report`. Always answers 204 (a report is
 * fire-and-forget, and the answer must not reveal what was kept); a body that
 * is too large, of another type or not a CSP report is dropped.
 */
export function createCspReportHandler({
  dsn,
  environment,
  forward = fetch,
}: CspReportHandlerOptions) {
  return async function POST(request: Request): Promise<Response> {
    const sentry = sentryReporting(dsn, environment);
    const contentType = (request.headers.get("content-type") ?? "")
      .split(";")[0]
      ?.trim()
      .toLowerCase();
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (
      !(sentry && contentType && ACCEPTED_TYPES.includes(contentType)) ||
      declared > MAX_BODY_BYTES
    ) {
      return NO_CONTENT();
    }
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) {
      return NO_CONTENT();
    }
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      return NO_CONTENT();
    }
    const clean = scrubCspReport(payload);
    if (clean === null) {
      return NO_CONTENT();
    }
    const headers: Record<string, string> = {
      "Content-Type": contentType,
    };
    const userAgent = request.headers.get("user-agent");
    if (userAgent) {
      headers["User-Agent"] = userAgent;
    }
    try {
      await forward(sentry.reportUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(clean),
        signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
      });
    } catch {
      // Sentry being unreachable must not surface to the browser.
    }
    return NO_CONTENT();
  };
}
