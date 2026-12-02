// Automatic production rollback decision (issue #2338).
//
// When a release published through pipeline-prod.yml fails external acceptance
// (core.sh phase `smoke`), the pipeline redeploys the previous published release,
// but only when that is safe and only once:
//
//   - the previous release is the highest published vX.Y.Z below the failed tag
//     (drafts, prereleases and the failed tag itself are skipped);
//   - no Alembic migration between the two tags is a contract migration
//     (`CONTRACT = ` marker, docs/api/development.md). Expand-only migrations
//     leave a schema the previous code still runs on;
//   - this failed release was not already rolled back once.
//
//   rollback-decision.mjs decide    FAILED_TAG, FAILED_PHASE, ALREADY_ROLLED_BACK
//   rollback-decision.mjs digests   PREVIOUS_TAG: repo@digest of each release image
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { digestOf, imageRepositories } from "./promote-images.mjs";

const RELEASE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/u;
const COMMIT = /^[0-9a-f]{40}$/u;

/** Every Alembic history: the main one and each domain's own. */
export const MIGRATION_PATHS = [
  "apps/api/fastapi/alembic/versions/*.py",
  "apps/api/fastapi/src/*/migrations/versions/*.py",
];

/** The phase core.sh reports when the release runs but fails acceptance. */
export const ACCEPTANCE_PHASE = "smoke";

function versionOf(tag) {
  const match = RELEASE_TAG.exec(tag ?? "");
  return match ? match.slice(1).map(Number) : null;
}

function compareVersions(a, b) {
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/**
 * The newest published vX.Y.Z release below the failed tag, or null. Ordering is
 * by version, not publish date: tags are strictly increasing (release runbook).
 */
export function previousRelease(failedTag, releases) {
  const failed = versionOf(failedTag);
  if (!failed) throw new Error(`Not a vX.Y.Z release tag: ${failedTag}`);
  let best = null;
  for (const release of releases) {
    if (release.isDraft || release.isPrerelease) continue;
    if (release.tagName === failedTag) continue;
    const version = versionOf(release.tagName);
    if (!version || compareVersions(version, failed) >= 0) continue;
    if (!best || compareVersions(version, best.version) > 0)
      best = { tag: release.tagName, version };
  }
  return best?.tag ?? null;
}

/**
 * Migration files added between the tags that carry a CONTRACT marker. Only an
 * added file holds a revision the failed deploy ran for the first time: a file
 * the previous release already shipped was applied while that release was live,
 * so a later edit to it (v1.17.0 edited 2026-11-29_payments_wipay.py) changes no
 * production schema. Rename detection is off, so a renamed file (which may also
 * have been edited into a new revision) counts as added and is checked too.
 */
export function contractMigrations(previousTag, failedTag, git) {
  const changed = git([
    "diff",
    "--name-only",
    "--no-renames",
    "--diff-filter=A",
    `${previousTag}..${failedTag}`,
    "--",
    ...MIGRATION_PATHS,
  ])
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (changed.length === 0) return [];
  let found;
  try {
    found = git([
      "grep",
      "-l",
      "-E",
      "^CONTRACT = ",
      failedTag,
      "--",
      ...changed,
    ]);
  } catch (error) {
    // git grep exits 1 when nothing matches; anything else is a real failure.
    if (error.status === 1) return [];
    throw error;
  }
  const prefix = `${failedTag}:`;
  return found
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (line.startsWith(prefix) ? line.slice(prefix.length) : line))
    .sort();
}

/**
 * Whether to roll back. Returns { decision, reason, previousTag, contracts }:
 * `skip` (failed in a known phase before acceptance; core.sh already kept or
 * reported the previous release), `rollback`, or `stop` (alert a person instead,
 * including when the failed phase is unknown).
 */
export function decide({
  failedTag,
  failedPhase,
  alreadyRolledBack,
  releases,
  git,
}) {
  // Deploy failed but did not say where (core delivery never ran, or the output
  // did not reach the pipeline): a person must look, so this is not silent.
  if (!failedPhase)
    return {
      decision: "stop",
      reason:
        "the deploy failed but its failed phase is unknown, so no automatic rollback was attempted",
      previousTag: "",
      contracts: [],
    };
  if (failedPhase !== ACCEPTANCE_PHASE)
    return {
      decision: "skip",
      reason: `the deploy failed in phase '${failedPhase}', not at external acceptance`,
      previousTag: "",
      contracts: [],
    };
  if (alreadyRolledBack)
    return {
      decision: "stop",
      reason: `${failedTag} was already rolled back once; an automatic rollback never runs twice`,
      previousTag: "",
      contracts: [],
    };
  const previousTag = previousRelease(failedTag, releases);
  if (!previousTag)
    return {
      decision: "stop",
      reason: `no published release precedes ${failedTag}`,
      previousTag: "",
      contracts: [],
    };
  const contracts = contractMigrations(previousTag, failedTag, git);
  if (contracts.length > 0)
    return {
      decision: "stop",
      reason: `${failedTag} adds a contract migration since ${previousTag} (${contracts.join(", ")}), so ${previousTag} may not run on the new schema`,
      previousTag,
      contracts,
    };
  return {
    decision: "rollback",
    reason: `${failedTag} failed external acceptance and adds no contract migration since ${previousTag}`,
    previousTag,
    contracts,
  };
}

/**
 * The digests production accepted for a release. `publish-tags` tags every
 * deployed digest with the release tag only after the production deploy passed,
 * so `<repo>:<tag>` is exactly what ran (the list the release runbook copies from
 * the promotion run summary for a manual rollback). An image the release did not
 * have is left out; the API image is required.
 */
export function releaseDigests(tag, { owner, repository, docker }) {
  if (!versionOf(tag)) throw new Error(`Not a vX.Y.Z release tag: ${tag}`);
  const digests = [];
  for (const { key, repo } of imageRepositories(owner, repository)) {
    const digest = digestOf(`${repo}:${tag}`, docker);
    if (digest) digests.push(`${repo}@${digest}`);
    else if (key === "api")
      throw new Error(
        `${repo}:${tag} does not exist; ${tag} has no accepted images`
      );
  }
  return digests.join(" ");
}

function run(command) {
  return (args) =>
    execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    });
}

function output(values) {
  const lines = Object.entries(values)
    .map(([key, value]) => `${key}=${value}\n`)
    .join("");
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, lines);
  process.stdout.write(lines);
}

function summary(text) {
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command] = process.argv.slice(2);
  const env = process.env;
  const git = run("git");
  const gh = run("gh");
  try {
    if (command === "decide") {
      if (!versionOf(env.FAILED_TAG))
        throw new Error("FAILED_TAG must be vX.Y.Z");
      const releases = JSON.parse(
        gh([
          "release",
          "list",
          "--repo",
          env.GITHUB_REPOSITORY,
          "--limit",
          "100",
          "--json",
          "tagName,isDraft,isPrerelease",
        ])
      );
      const result = decide({
        failedTag: env.FAILED_TAG,
        failedPhase: env.FAILED_PHASE ?? "",
        alreadyRolledBack: env.ALREADY_ROLLED_BACK === "true",
        releases,
        git,
      });
      let previousSha = "";
      if (result.decision === "rollback") {
        previousSha = git(["rev-list", "-n", "1", result.previousTag]).trim();
        if (!COMMIT.test(previousSha))
          throw new Error(`Cannot resolve the commit of ${result.previousTag}`);
      }
      output({
        decision: result.decision,
        reason: result.reason,
        previous_tag: result.previousTag,
        previous_sha: previousSha,
      });
      summary(
        `Automatic rollback for ${env.FAILED_TAG}: **${result.decision}**. ${result.reason}.`
      );
    } else if (command === "digests") {
      const digests = releaseDigests(env.PREVIOUS_TAG ?? "", {
        owner: env.GITHUB_REPOSITORY_OWNER,
        repository: env.GITHUB_REPOSITORY,
        docker: run("docker"),
      });
      output({ digests });
      summary(
        `Accepted digests of ${env.PREVIOUS_TAG}:\n\n${digests
          .split(" ")
          .map((entry) => `- \`${entry}\``)
          .join("\n")}`
      );
    } else {
      throw new Error("Usage: rollback-decision.mjs decide|digests");
    }
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
