/*
  llms.txt (https://llmstxt.org) for the public Barrels sites: a plain Markdown
  map that AI assistants and answer engines read before the pages. Pure
  functions only, like seo.ts: each app passes its own site address and the
  same public items its sitemap lists, so the two never disagree.
*/

const WHITESPACE = /\s+/gu;
/**
 * Characters that could start a Markdown link, autolink, code span or escape.
 * `*` and `_` are kept: emphasis is harmless here, and URLs, emails and names
 * often contain them.
 */
const MARKDOWN = /[[\]<>`\\]/gu;
const HEADING_START = /^#+\s*/u;

/** One line of plain text from author- or business-typed fields: no line breaks, no Markdown. */
export function llmsPlain(value: string | null | undefined): string {
  return (value ?? "")
    .replace(WHITESPACE, " ")
    .replace(MARKDOWN, "")
    .trim()
    .replace(HEADING_START, "");
}

export interface LlmsLink {
  /** Shown after the link, after a colon. */
  readonly description?: string | null;
  readonly title: string;
  /** Absolute https URL on the site. */
  readonly url: string;
}

export interface LlmsSection {
  /** Said instead of the links when there are none (or the list could not be read). */
  readonly empty?: string;
  readonly heading: string;
  readonly links: readonly LlmsLink[];
}

const HTTPS_URL = /^https?:\/\/[^\s<>]+$/u;
const PARENTHESES = /[()]/gu;

/** A link target Markdown cannot misread: parentheses are percent-encoded. */
function linkTarget(url: string): string {
  return url.replace(PARENTHESES, (c) => (c === "(" ? "%28" : "%29"));
}

/** One line of trusted, hand-written text: whitespace collapsed, nothing stripped. */
function oneLine(value: string): string {
  return value.replace(WHITESPACE, " ").trim();
}

function linkLine(link: LlmsLink): string | null {
  const title = llmsPlain(link.title);
  if (!(title && HTTPS_URL.test(link.url))) {
    return null;
  }
  const description = llmsPlain(link.description);
  const target = linkTarget(link.url);
  return description
    ? `- [${title}](${target}): ${description}`
    : `- [${title}](${target})`;
}

/**
 * The llms.txt body: `# name`, a `> summary` line, an optional paragraph, then
 * one `##` section per group of links. `name`, `summary` and `details` are the
 * app's own hand-written text and are only put on one line; link titles and
 * descriptions are treated as typed text (`llmsPlain`). A link with no title
 * or no absolute URL is left out, as is a repeat of the same URL and title in
 * the same section; a section with no links shows its `empty` sentence, or is left out
 * when it has none.
 */
export function llmsText(input: {
  readonly details?: string;
  readonly name: string;
  readonly sections: readonly LlmsSection[];
  readonly summary: string;
}): string {
  const lines = [
    `# ${llmsPlain(input.name)}`,
    "",
    `> ${oneLine(input.summary)}`,
    "",
  ];
  if (input.details) {
    lines.push(oneLine(input.details), "");
  }
  for (const section of input.sections) {
    const seen = new Set<string>();
    const links = section.links
      .filter((link) => {
        // The same page under the same title once; different items on one
        // page (a menu's services) stay.
        const key = `${link.url}\n${link.title}`;
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      })
      .map(linkLine)
      .filter((line): line is string => line !== null);
    if (links.length === 0 && !section.empty) {
      continue;
    }
    lines.push(
      `## ${llmsPlain(section.heading)}`,
      "",
      ...(links.length > 0 ? links : [llmsPlain(section.empty)]),
      ""
    );
  }
  return lines.join("\n");
}

/**
 * The HTTP answer for `/llms.txt`. `complete: false` (a list could not be
 * read) is never stored by a cache, so a short outage is not served for an
 * hour. `maxAge` (seconds, default an hour) is shorter for fast-changing
 * lists such as weather alerts.
 */
export function llmsTxtResponse(
  body: string,
  complete = true,
  maxAge = 3600
): Response {
  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": complete ? `public, max-age=${maxAge}` : "no-store",
    },
  });
}
