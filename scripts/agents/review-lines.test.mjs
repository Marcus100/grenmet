import assert from "node:assert/strict";
import test from "node:test";
import { hasSecurityReview } from "../ops/promote-staging.mjs";
import { securityReviewerMissing } from "./review-gate.mjs";
import {
  securityReviewHead,
  securityReviews,
  securityReviewsFor,
} from "./review-lines.mjs";

const HEAD = "131c793c2f08e6460800643afd84483135c01fb9";

// Lines copied from real PR bodies (#2773, #2777, #2747) before the fix.
const REAL_ACCEPTED = [
  [
    "#2773",
    "Security review: no open findings (security-reviewer, 131c793c2f08e6460800643afd84483135c01fb9; delta after a full pass at c7008ac04).",
    "131c793c2f08e6460800643afd84483135c01fb9",
  ],
  [
    "#2747",
    "Security review: no open findings (security-reviewer, 295de5048aa37818548dc0a51d65584cb9500968)",
    "295de5048aa37818548dc0a51d65584cb9500968",
  ],
];

// Text after the closing parenthesis is "something else extra": rejected.
const REAL_REJECTED = [
  [
    "#2777 (nested parentheses)",
    "Security review: no open findings (security-reviewer, cb361e46184dade6cbab7237781d07dded977268; full rule-preservation pass at 76727739d, delta at cb361e461. Follow-up: the permissions line says org/admin routes; me routes still need own-record checks (existing rule in the API AGENTS.md).)",
  ],
  [
    "#2776",
    "Security review: no open findings (security-reviewer, 62396cd6bdee64b09f93a5dbfbc1cf691075be85; full pass at 0566a85b7, deltas at e68e4677c and 62396cd6b). Code review: no blocking findings at 0566a85b7; its items fixed.",
  ],
  [
    "#2783",
    "Security review: no open findings (security-reviewer, 7bb4fa22d973afd6f7a19e3feedb07cdede243f6; full pass at e8099d95c, delta at 7bb4fa22d). Low left: the temp copy of plan.mjs is not removed.",
  ],
  [
    "#2747 prose",
    "Security review: no open findings blocking merge (security-reviewer, full pass at 910271bf0; head 3863ca176d5a8b7de9148223291a5198d78da45c differs only by one test timeout line).",
  ],
];

for (const [pr, line, sha] of REAL_ACCEPTED) {
  test(`accepts the real line from ${pr}`, () => {
    assert.equal(securityReviewHead(line), sha);
    assert.equal(hasSecurityReview(line, sha), true);
    assert.equal(
      securityReviewerMissing(line, sha),
      undefined
    );
  });
}

for (const [pr, line] of REAL_REJECTED) {
  test(`rejects the real line from ${pr}: text after the parenthesis`, () => {
    assert.equal(securityReviewHead(line), null);
    assert.equal(hasSecurityReview(line, HEAD), false);
  });
}

test("accepts the strict form and keeps the reviewer", () => {
  const line = `Security review: no open findings (security-reviewer, ${HEAD})`;
  assert.deepEqual(securityReviews(line), [
    { reviewer: "security-reviewer", sha: HEAD },
  ]);
  assert.equal(hasSecurityReview(`intro\n${line}\noutro`, HEAD), true);
  assert.equal(securityReviewsFor(line, HEAD.toUpperCase()).length, 1);
});

test("accepts free text after the sha, with and without spaces", () => {
  for (const tail of ["; full pass at 9336678d7", ";delta", "; a b c"]) {
    const line = `Security review: no open findings (security-reviewer, ${HEAD}${tail})`;
    assert.equal(hasSecurityReview(line, HEAD), true, tail);
  }
});

test("rejects other extras: text before the sha, after the parenthesis, a comma", () => {
  for (const line of [
    `Security review: no open findings (security-reviewer, full pass, ${HEAD})`,
    `Security review: no open findings (security-reviewer, ${HEAD}) extra`,
    `Security review: no open findings (security-reviewer, ${HEAD} extra)`,
    `Security review: no open findings (security-reviewer, ${HEAD}, extra)`,
    `Note: Security review: no open findings (security-reviewer, ${HEAD})`,
    `> Security review: no open findings (security-reviewer, ${HEAD})`,
    `  Security review: no open findings (security-reviewer, ${HEAD})`,
  ]) {
    assert.equal(hasSecurityReview(line, HEAD), false, line);
  }
});

test("a wrong head sha does not count", () => {
  const line = `Security review: no open findings (security-reviewer, ${HEAD}; delta at c7008ac04)`;
  assert.equal(hasSecurityReview(line, "0".repeat(40)), false);
  assert.equal(securityReviewerMissing(line, "0".repeat(40)) !== undefined, true);
});

test("a short sha neither matches the line nor the head", () => {
  const short = HEAD.slice(0, 7);
  const line = `Security review: no open findings (security-reviewer, ${short})`;
  assert.equal(securityReviewHead(line), null);
  assert.equal(hasSecurityReview(line, short), false);
  const full = `Security review: no open findings (security-reviewer, ${HEAD})`;
  assert.equal(hasSecurityReview(full, short), false);
});

test("a line inside an HTML comment does not count", () => {
  const line = `Security review: no open findings (security-reviewer, ${HEAD}; delta)`;
  for (const body of [
    `<!--\n${line}\n-->`,
    `<!-- ${line} -->`,
    `text\n<!--\n${line}\n`,
  ]) {
    assert.equal(hasSecurityReview(body, HEAD), false, body);
    assert.equal(securityReviewHead(body), null, body);
  }
  assert.equal(hasSecurityReview(`<!-- note -->\n${line}`, HEAD), true);
});

test("risk:high needs the security-reviewer, with free text allowed", () => {
  const other = `Security review: no open findings (code-reviewer, ${HEAD}; x)`;
  assert.notEqual(securityReviewerMissing(other, HEAD), undefined);
});

test("text after a first closing parenthesis does not pass", () => {
  const line = `Security review: no open findings (security-reviewer, ${HEAD}; ok). Code review: x (y)`;
  assert.equal(hasSecurityReview(line, HEAD), false);
});

test("the line cannot be split across two lines", () => {
  const body = `Security review: no open findings (security-reviewer,\n${HEAD})`;
  assert.equal(hasSecurityReview(body, HEAD), false);
});

test("a line inside a code fence does not count", () => {
  const line = `Security review: no open findings (security-reviewer, ${HEAD})`;
  for (const body of [`\`\`\`\n${line}\n\`\`\``, `~~~text\n${line}\n~~~`, `\`\`\`\n${line}`]) {
    assert.equal(hasSecurityReview(body, HEAD), false, body);
  }
  assert.equal(hasSecurityReview(`\`\`\`\nx\n\`\`\`\n${line}`, HEAD), true);
});

test("a CRLF body still passes", () => {
  const line = `Security review: no open findings (security-reviewer, ${HEAD}; delta at c7008ac04).`;
  assert.equal(hasSecurityReview(`intro\r\n${line}\r\nend\r\n`, HEAD), true);
});

test("a closer indented four spaces does not close the fence", () => {
  const line = `Security review: no open findings (security-reviewer, ${HEAD})`;
  const body = `\`\`\`\n    \`\`\`\n${line}`;
  assert.equal(hasSecurityReview(body, HEAD), false);
  assert.equal(hasSecurityReview(`\`\`\`\n   \`\`\`\n${line}`, HEAD), true);
});
