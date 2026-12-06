// Pass or fail for one page load, and the pull request comment (#2760).

export const MAX_LAYOUT_SHIFT = 0.1;
export const MAX_MESSAGE = 200;
export const MAX_COMMENT = 20_000;

const failedResource = /^Failed to load resource/u;
const signInPath = /(?:^|\/)(?:sign-?in|log-?in|auth)(?:\/|$)/u;

// A console error that is only a failed network request (favicon, an unseeded
// API, a third-party host). The document status is judged separately.
export function isBenignConsoleError(text) {
  return failedResource.test(text);
}

// True when a page that was not a sign-in page ended on one: nothing rendered.
export function redirectedToSignIn(route, finalPath) {
  return signInPath.test(finalPath) && !signInPath.test(route);
}

const clip = (text) =>
  text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE)}...` : text;

// Inline code span that backticks and line breaks cannot break out of.
export const code = (text) =>
  `\`${clip(String(text)).replaceAll("`", "'").replaceAll(/\s+/gu, " ")}\``;

// observed: { status, pageErrors, consoleErrors, layoutShift }
export function problemsOf(observed) {
  const problems = [];
  if (!observed.status || observed.status >= 400)
    problems.push(`document status ${observed.status ?? "none"}`);
  for (const e of observed.pageErrors) problems.push(`page error: ${clip(e)}`);
  for (const e of observed.consoleErrors)
    if (!isBenignConsoleError(e)) problems.push(`console error: ${clip(e)}`);
  if (observed.layoutShift > MAX_LAYOUT_SHIFT)
    problems.push(
      `layout shift ${observed.layoutShift.toFixed(3)} is above ${MAX_LAYOUT_SHIFT}`
    );
  return problems;
}

export const COMMENT_MARKER = "<!-- ui-smoke -->";

// results: [{ app, route, variant, problems: string[], redirected?: boolean }]
export function commentBody({ plan, results, runUrl, setupFailed = false }) {
  const lines = [COMMENT_MARKER];
  const failed = results.filter((r) => r.problems.length > 0);
  if (plan.apps.length === 0) {
    lines.push("### UI smoke: no covered app changed", "");
  } else {
    const redirected = results.filter((r) => r.redirected);
    const ok = !setupFailed && failed.length === 0 && results.length > 0;
    lines.push(`### UI smoke: ${ok ? "passed" : "failed"}`, "");
    for (const a of plan.apps) {
      const rows = results.filter((r) => r.app === a.app);
      const bad = rows.filter((r) => r.problems.length > 0).length;
      lines.push(
        `- **${a.app}**: ${a.routes.map(code).join(", ")} (${rows.length} loads at 390 and 1440 px, light and dark, ${bad} failing)`
      );
    }
    if (setupFailed || results.length === 0)
      lines.push("", "The smoke did not produce results; see the run log.");
    const shown = new Set();
    for (const r of redirected) {
      const key = `${r.app} ${r.route}`;
      if (shown.has(key)) continue;
      shown.add(key);
      lines.push(
        "",
        `Not rendered (redirected to sign-in, so only the sign-in page was checked): ${code(r.app)} ${code(r.route)}`
      );
    }
    for (const r of failed.slice(0, 20))
      lines.push(
        "",
        `Failing: ${code(r.app)} ${code(r.route)} (${code(r.variant)}): ${r.problems.map(code).join("; ")}`
      );
  }
  if (plan.unsupported.length > 0)
    lines.push(
      "",
      `Not covered (no Playwright setup, so NOT checked): ${plan.unsupported.map(code).join(", ")}`
    );
  if (plan.apps.length > 0)
    lines.push(
      "",
      `Screenshots: artifact \`ui-smoke\` on [the run](${runUrl}).`
    );
  const body = lines.join("\n");
  return body.length > MAX_COMMENT
    ? `${body.slice(0, MAX_COMMENT)}\n\n(comment shortened)`
    : body;
}
