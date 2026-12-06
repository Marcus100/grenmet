// The one parser for the PR-body line an agent writes after a clean
// security-reviewer pass:
//
//   Security review: no open findings (<reviewer>, <40-hex head sha>)
//   Security review: no open findings (<reviewer>, <sha>; <free text>)
//
// The optional "; <free text>" sits inside the parentheses, after the sha, and
// nothing else may follow the closing parenthesis except one full stop. The staging promotion
// (scripts/ops/promote-staging.mjs) and the merge gate
// (scripts/agents/review-gate.mjs) both read the line through this module so
// they cannot drift apart (#2792). The merge hook's own REVIEW_LINES check in
// .claude/hooks/block-dangerous-git.mjs is a separate, stricter copy.

// Reviewer: no commas or parentheses. Sha: exactly 40 hex digits, ended by the
// closing parenthesis or by ";". Free text runs to the last ")" on the line.
export const SECURITY_REVIEW_LINE =
  /^Security review: no open findings \(([^(),\n]+),\s*([0-9a-f]{40})(?:;[^\n]*)?\)\.?[ \t]*\r?$/gimu;

// An HTML comment renders as nothing on GitHub, so a line inside one is not a
// review (#2254). An unterminated comment hides the rest of the body.
const HTML_COMMENT = /<!--[\s\S]*?(?:-->|$)/gu;

/** Every well-formed review line in the visible body: { reviewer, sha }. */
export function securityReviews(body) {
  const visible = String(body ?? "").replace(HTML_COMMENT, "");
  return [...visible.matchAll(SECURITY_REVIEW_LINE)].map((match) => ({
    reviewer: match[1].trim(),
    sha: match[2].toLowerCase(),
  }));
}

/** The head sha named by the last well-formed review line, or null. */
export function securityReviewHead(body) {
  return securityReviews(body).at(-1)?.sha ?? null;
}

/** The review lines naming exactly this 40-character head sha. */
export function securityReviewsFor(body, head) {
  const wanted = String(head ?? "").toLowerCase();
  if (wanted.length !== 40) return [];
  return securityReviews(body).filter((review) => review.sha === wanted);
}
