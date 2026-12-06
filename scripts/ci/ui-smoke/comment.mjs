// Writes the pull request comment body from the plan and the recorded results.
// usage: node comment.mjs <plan.json> <results.jsonl> <run-url> <setup-failed> > comment.md
import { existsSync, readFileSync } from "node:fs";
import { commentBody } from "./verdict.mjs";

const [planFile, resultsFile, runUrl, setupFailed] = process.argv.slice(2);
const plan = JSON.parse(readFileSync(planFile, "utf8"));
const results = existsSync(resultsFile)
  ? readFileSync(resultsFile, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l))
  : [];
process.stdout.write(
  `${commentBody({ plan, results, runUrl, setupFailed: setupFailed === "true" })}\n`
);
