#!/usr/bin/env node
// Lists the Playwright tests that passed only after a retry (flaky), from a
// JSON report (`playwright test --reporter=json`). ADR-0081 step 7, #3075.
//
//   node scripts/testing/flaky-report.mjs <report.json>          list them
//   node scripts/testing/flaky-report.mjs <report.json> --fail   exit 1 if any
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** True when the test ended passed but an earlier attempt did not. */
function isFlaky(test) {
  if (test.status === "flaky") return true;
  const results = test.results ?? [];
  const last = results.at(-1);
  return (
    last?.status === "passed" &&
    results.slice(0, -1).some((result) => result.status !== "passed")
  );
}

/** [{ file, title, project, retries }] for every flaky test in the report. */
export function flakyTests(report) {
  const found = [];
  const visit = (suite, titles) => {
    const path = suite.title && !suite.file ? [...titles, suite.title] : titles;
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        if (isFlaky(test)) {
          found.push({
            file: spec.file ?? suite.file ?? "",
            title: [...path, spec.title].join(" > "),
            project: test.projectName ?? "",
            retries: Math.max((test.results ?? []).length - 1, 0),
          });
        }
      }
    }
    for (const child of suite.suites ?? []) visit(child, path);
  };
  for (const suite of report.suites ?? []) visit(suite, []);
  return found;
}

export function formatFlaky(flaky) {
  return flaky
    .map(({ file, title, project, retries }) => {
      const where = project ? ` [${project}]` : "";
      const noun = retries === 1 ? "retry" : "retries";
      return `${file} > ${title}${where} (passed after ${retries} ${noun})`;
    })
    .join("\n");
}

function main(argv) {
  const file = argv.find((arg) => !arg.startsWith("--"));
  if (!file) {
    console.error("usage: flaky-report.mjs <report.json> [--fail]");
    return 2;
  }
  const flaky = flakyTests(JSON.parse(readFileSync(file, "utf8")));
  console.log(
    flaky.length === 0
      ? "No flaky tests."
      : `Flaky tests (${flaky.length}):\n${formatFlaky(flaky)}`
  );
  return flaky.length > 0 && argv.includes("--fail") ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
