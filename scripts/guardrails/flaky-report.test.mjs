// Tests for scripts/testing/flaky-report.mjs (#3075).
import assert from "node:assert/strict";
import test from "node:test";
import { flakyTests, formatFlaky } from "../testing/flaky-report.mjs";

const FIRST_LINE =
  /^a\.spec\.ts > Sign-in > shows an error \[desktop\] \(passed after 1 retry\)$/u;
const attempt = (status) => ({ status });
const report = {
  suites: [
    {
      title: "a.spec.ts",
      file: "a.spec.ts",
      specs: [
        {
          title: "steady",
          file: "a.spec.ts",
          tests: [{ projectName: "desktop", results: [attempt("passed")] }],
        },
      ],
      suites: [
        {
          title: "Sign-in",
          specs: [
            {
              title: "shows an error",
              file: "a.spec.ts",
              tests: [
                {
                  projectName: "desktop",
                  status: "flaky",
                  results: [attempt("failed"), attempt("passed")],
                },
                {
                  projectName: "phone",
                  results: [attempt("timedOut"), attempt("passed")],
                },
                {
                  projectName: "broken",
                  results: [attempt("failed"), attempt("failed")],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

test("lists only tests that passed after a failed attempt", () => {
  const flaky = flakyTests(report);
  assert.deepEqual(
    flaky.map((item) => item.project),
    ["desktop", "phone"]
  );
  assert.equal(flaky[0].title, "Sign-in > shows an error");
  assert.equal(flaky[0].retries, 1);
});

test("a clean or empty report has no flaky tests", () => {
  assert.deepEqual(flakyTests({}), []);
  assert.deepEqual(flakyTests({ suites: [] }), []);
  assert.equal(formatFlaky([]), "");
});

test("the output names file, title, project and retries", () => {
  assert.match(formatFlaky(flakyTests(report)).split("\n")[0], FIRST_LINE);
});
