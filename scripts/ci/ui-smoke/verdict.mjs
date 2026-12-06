// Pass or fail for one page load, and the pull request comment (#2760).

export const MAX_LAYOUT_SHIFT = 0.1;

// observed: { status, pageErrors: string[], consoleErrors: string[], layoutShift: number }
export function problemsOf(observed) {
  const problems = [];
  if (!observed.status || observed.status >= 400)
    problems.push(`document status ${observed.status ?? "none"}`);
  for (const e of observed.pageErrors) problems.push(`page error: ${e}`);
  for (const e of observed.consoleErrors) problems.push(`console error: ${e}`);
  if (observed.layoutShift > MAX_LAYOUT_SHIFT)
    problems.push(
      `layout shift ${observed.layoutShift.toFixed(3)} is above ${MAX_LAYOUT_SHIFT}`
    );
  return problems;
}

export const COMMENT_MARKER = "<!-- ui-smoke -->";

// results: [{ app, route, variant, problems: string[] }]
export function commentBody({ plan, results, runUrl, setupFailed = false }) {
  const failed = results.filter((r) => r.problems.length > 0);
  const ok = !setupFailed && failed.length === 0 && results.length > 0;
  const lines = [
    COMMENT_MARKER,
    `### UI smoke: ${ok ? "passed" : "failed"}`,
    "",
  ];
  for (const a of plan.apps) {
    const rows = results.filter((r) => r.app === a.app);
    const bad = rows.filter((r) => r.problems.length > 0).length;
    lines.push(
      `- **${a.app}**: ${a.routes.map((r) => `\`${r}\``).join(", ")} (${rows.length} loads at 390 and 1440 px, light and dark, ${bad} failing)`
    );
  }
  if (setupFailed || results.length === 0)
    lines.push("", "The smoke did not produce results; see the run log.");
  for (const r of failed.slice(0, 20))
    lines.push(
      "",
      `Failing: ${r.app} \`${r.route}\` (${r.variant}): ${r.problems.join("; ")}`
    );
  if (plan.unsupported.length > 0)
    lines.push(
      "",
      `Not covered yet (no Playwright setup): ${plan.unsupported.join(", ")}`
    );
  lines.push("", `Screenshots: artifact \`ui-smoke\` on [the run](${runUrl}).`);
  return lines.join("\n");
}
