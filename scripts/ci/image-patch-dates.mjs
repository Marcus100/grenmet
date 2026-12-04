#!/usr/bin/env node
// Date-keyed OS package upgrades in the release images (issue #1142).
//
// Every web Dockerfile runs `apk upgrade` behind ARG ALPINE_PATCH_DATE, and the
// API runs `apt-get upgrade` behind ARG DEBIAN_PATCH_DATE. BuildKit reuses the
// cached upgrade layer until that date changes, so fixing an OS package CVE in
// a reused image means bumping one date. This keeps those dates consistent and
// lets the daily image scan decide which Dockerfiles to bump.
//
//   image-patch-dates.mjs check                     every date valid, one per family
//   image-patch-dates.mjs bump <YYYY-MM-DD> [family] set the date (alpine | debian | all)
//   image-patch-dates.mjs plan <key>=<trivy.json>... which Dockerfiles a bump fixes
//   image-patch-dates.mjs floors <plan.json>         raise Debian version floors (issue #2622)
//   image-patch-dates.mjs targets tags <tag>...      scan matrix: every image at each tag
//   image-patch-dates.mjs targets digests "<list>"   scan matrix: promoted digests
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate } from "./check-vulnerabilities.mjs";
import { imageRepositories, parseDigests } from "./promote-images.mjs";
import { webImages } from "./release-scope.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const TAG = /^[\w][\w.-]{0,127}$/u;
const ARG_LINE = /^ARG (ALPINE|DEBIAN)_PATCH_DATE=(\S*)$/mu;
const OS_TARGET = /\((alpine|debian) [^)]+\)$/u;

export const FAMILIES = { alpine: "ALPINE", debian: "DEBIAN" };

/**
 * Release image key → `{ dockerfile, scope }`, the API first. `scope` matches
 * the build workflows' scan scope (Dockerfile#target), which keys exceptions.
 * cms-migrate shares cms's Dockerfile.
 */
export function releaseImages() {
  const api = "apps/api/fastapi/Dockerfile.prod";
  const images = new Map([
    ["api", { dockerfile: api, scope: `${api}#runtime` }],
  ]);
  for (const image of webImages) {
    const dockerfile = `${image.path}/Dockerfile`;
    images.set(image.image, {
      dockerfile,
      scope: `${dockerfile}#${image.target ?? "runner"}`,
    });
  }
  return images;
}

export function isValidDate(value) {
  if (!DATE.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().startsWith(value)
  );
}

/** The patch-date ARG of one Dockerfile: `{ family, date }`, or null. */
export function readPatchDate(text) {
  const match = ARG_LINE.exec(text);
  if (!match) {
    return null;
  }
  return { family: match[1].toLowerCase(), date: match[2] };
}

/** Text with the patch date set to `date`; never moves a date backwards. */
export function bumpPatchDate(text, date) {
  if (!isValidDate(date)) {
    throw new Error(`Invalid patch date: ${date}`);
  }
  const current = readPatchDate(text);
  if (!current) {
    throw new Error("No ALPINE_PATCH_DATE or DEBIAN_PATCH_DATE ARG");
  }
  // A garbage current date would sort above real dates and block every bump.
  if (!isValidDate(current.date)) {
    throw new Error(`Invalid current patch date: ${current.date}`);
  }
  if (current.date >= date) {
    return text;
  }
  return text.replace(
    ARG_LINE,
    `ARG ${FAMILIES[current.family]}_PATCH_DATE=${date}`
  );
}

/** Problems with the dates across Dockerfiles: `{ path: text }` in, strings out. */
export function checkPatchDates(texts) {
  const errors = [];
  const byFamily = new Map();
  for (const [path, text] of Object.entries(texts)) {
    const current = readPatchDate(text);
    if (!current) {
      errors.push(`${path}: no ALPINE_PATCH_DATE or DEBIAN_PATCH_DATE ARG`);
      continue;
    }
    if (!isValidDate(current.date)) {
      errors.push(`${path}: invalid patch date ${current.date}`);
    }
    const dates = byFamily.get(current.family) ?? new Set();
    dates.add(current.date);
    byFamily.set(current.family, dates);
  }
  for (const [family, dates] of byFamily) {
    if (dates.size > 1) {
      errors.push(
        `${family} Dockerfiles disagree on the patch date: ${[...dates].sort().join(", ")}`
      );
    }
  }
  return errors;
}

/** The OS family of a Trivy target such as "image (alpine 3.22.2)", or null. */
export function osFamily(target) {
  return OS_TARGET.exec(target ?? "")?.[1] ?? null;
}

/**
 * From blocked findings per image (`[{ key, blocked }]`, `blocked` as returned
 * by check-vulnerabilities.mjs evaluate), the Dockerfiles a patch-date bump
 * can fix and the findings it cannot (language packages, unknown images).
 */
export function planFixes(scans, images = releaseImages()) {
  const bump = new Set();
  const unfixable = [];
  const floors = new Map();
  for (const { key, blocked } of scans) {
    for (const finding of blocked) {
      const path = images.get(key)?.dockerfile;
      const family = osFamily(finding.target);
      if (path && family) {
        bump.add(path);
        if (family === "debian") {
          addFloor(floors, path, finding);
        }
      } else {
        unfixable.push({ key, ...finding });
      }
    }
  }
  return {
    bump: [...bump].sort(),
    floors: [...floors.values()].sort((a, b) =>
      `${a.dockerfile}\t${a.package}`.localeCompare(
        `${b.dockerfile}\t${b.package}`
      )
    ),
    unfixable,
  };
}

const PACKAGE = /^[a-z0-9][a-z0-9.+-]*$/u;

function epochOf(version) {
  const colon = version.indexOf(":");
  return colon === -1 ? 0 : Number(version.slice(0, colon));
}

/**
 * A floor only when it is sane: a well-formed package and versions, the same
 * epoch as the installed package, and a fix newer than what is installed.
 */
export function floorFor(finding) {
  const version = firstFixedVersion(finding.fixedVersion);
  const installed = String(finding.installedVersion ?? "").trim();
  if (
    !(version && PACKAGE.test(finding.package ?? "") && VERSION.test(installed))
  ) {
    return null;
  }
  if (
    epochOf(version) !== epochOf(installed) ||
    compareDebianVersions(version, installed) <= 0
  ) {
    return null;
  }
  return { package: finding.package, version };
}

function addFloor(floors, path, finding) {
  const floor = floorFor(finding);
  if (!floor) {
    return;
  }
  const id = `${path}\t${floor.package}`;
  const current = floors.get(id);
  if (!current || compareDebianVersions(floor.version, current.version) > 0) {
    floors.set(id, { dockerfile: path, ...floor });
  }
}
const VERSION = /^(?:\d+:)?[0-9][A-Za-z0-9.+~-]*$/u;

/** The first version in Trivy's FixedVersion ("1.2-1, 1.3-1"), if well formed. */
export function firstFixedVersion(value) {
  const first = String(value ?? "")
    .split(",")[0]
    .trim();
  return VERSION.test(first) ? first : null;
}

const LETTER = /[A-Za-z]/u;
const CHUNKS = /(\D*)(\d*)/gu;

/** dpkg's character order: "~" before the end, letters before other marks. */
function orderOf(char) {
  if (char === "~") {
    return -1;
  }
  if (char === undefined) {
    return 0;
  }
  return LETTER.test(char) ? char.charCodeAt(0) : char.charCodeAt(0) + 256;
}

/** Alternating `[text, number]` chunks, as dpkg walks a version part. */
function chunks(part) {
  return [...part.matchAll(CHUNKS)]
    .filter((match) => match[0] !== "")
    .map((match) => [match[1], Number(match[2] || "0")]);
}

function compareText(a, b) {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = orderOf(a[index]) - orderOf(b[index]);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

function comparePart(a, b) {
  const left = chunks(a);
  const right = chunks(b);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const [leftText, leftNumber] = left[index] ?? ["", 0];
    const [rightText, rightNumber] = right[index] ?? ["", 0];
    const difference =
      compareText(leftText, rightText) || leftNumber - rightNumber;
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

function splitVersion(version) {
  const colon = version.indexOf(":");
  const epoch = colon === -1 ? 0 : Number(version.slice(0, colon));
  const rest = colon === -1 ? version : version.slice(colon + 1);
  const dash = rest.lastIndexOf("-");
  return dash === -1
    ? { epoch, upstream: rest, revision: "" }
    : { epoch, upstream: rest.slice(0, dash), revision: rest.slice(dash + 1) };
}

/** dpkg --compare-versions order: negative, zero or positive. */
export function compareDebianVersions(a, b) {
  const left = splitVersion(a);
  const right = splitVersion(b);
  return (
    left.epoch - right.epoch ||
    comparePart(left.upstream, right.upstream) ||
    comparePart(left.revision, right.revision)
  );
}

/**
 * Raise the `dpkg --compare-versions … ge '<floor>'` checks in a Dockerfile.
 * Never lowers a floor. Packages without a floor line are returned in
 * `missing`: the upgrade still fixes them, and a person decides on a new line.
 */
const FLOOR_LINE =
  /(dpkg-query -W -f='\$\{Version\}' )([^)\s]+)(\)" ge ')([^']+)(')/gu;

export function raiseFloors(text, floors) {
  let next = text;
  const raised = [];
  const missing = [];
  for (const { package: name, version } of floors) {
    if (!(PACKAGE.test(name) && VERSION.test(version))) {
      throw new Error(`Invalid floor ${name} ${version}`);
    }
    // Fixed pattern, compared by name: no RegExp is built from data.
    let found = false;
    next = next.replace(
      FLOOR_LINE,
      (whole, head, pkg, middle, current, tail) => {
        if (pkg !== name) {
          return whole;
        }
        found = true;
        if (compareDebianVersions(version, current) <= 0) {
          return whole;
        }
        raised.push(`${name} ${current} -> ${version}`);
        return `${head}${pkg}${middle}${version}${tail}`;
      }
    );
    if (!found) {
      missing.push(name);
    }
  }
  return { text: next, raised, missing };
}

/**
 * Images to scan, as a workflow matrix: `[{ key, ref, scope, name }]`.
 * `digests` is the promote output (`repo@sha256:… …`); otherwise every
 * release image at each of `tags` (for example dev, staging, latest).
 */
export function scanTargets({ owner, repository, digests, tags = [] }) {
  const images = releaseImages();
  const repositories = imageRepositories(owner, repository);
  const targets = [];
  const add = (key, ref, label) => {
    const scope = images.get(key)?.scope;
    if (!scope) {
      throw new Error(`No Dockerfile scope for image ${key}`);
    }
    targets.push({ key, ref, scope, name: `${key}-${label}` });
  };
  if (digests) {
    for (const { repo, digest } of parseDigests(digests)) {
      const match = repositories.find((item) => item.repo === repo);
      if (!match) {
        throw new Error(`Digest for an unknown repository: ${repo}`);
      }
      add(match.key, `${repo}@${digest}`, digest.slice(7, 19));
    }
    return targets;
  }
  for (const tag of tags) {
    if (!TAG.test(tag)) {
      throw new Error(`Invalid tag: ${tag}`);
    }
    for (const { key, repo } of repositories) {
      add(key, `${repo}:${tag}`, tag);
    }
  }
  return targets;
}

function readTexts(paths, root = ROOT) {
  return Object.fromEntries(
    paths.map((path) => [path, readFileSync(`${root}${path}`, "utf8")])
  );
}

function uniqueFiles() {
  return [
    ...new Set([...releaseImages().values()].map((image) => image.dockerfile)),
  ];
}

/**
 * The checkout whose Dockerfiles check, bump and floors edit. The workflow
 * runs this script from a pristine dev checkout and points IMAGE_PATCH_ROOT at
 * the fix branch's worktree, so no script from that branch ever runs (#2622).
 */
export function targetRoot(env = process.env) {
  const root = env.IMAGE_PATCH_ROOT;
  return root ? `${resolve(root)}${sep}` : ROOT;
}

export function run(argv, { log = console.log, env = process.env } = {}) {
  const [command, ...rest] = argv;
  const root = targetRoot(env);
  if (command === "check") {
    const errors = checkPatchDates(readTexts(uniqueFiles(), root));
    log(
      errors.length ? errors.join("\n") : "Image patch dates are consistent."
    );
    return errors.length ? 1 : 0;
  }
  if (command === "bump") {
    return runBump(rest, { log, root });
  }
  if (command === "plan") {
    return runPlan(rest, { log });
  }
  if (command === "floors") {
    return runFloors(rest, { log, root });
  }
  if (command === "targets") {
    return runTargets(rest, { log, env });
  }
  throw new Error(
    "Usage: image-patch-dates.mjs check | bump <date> | plan | floors <plan.json> | targets"
  );
}

function runBump([date, family = "all"], { log, root }) {
  if (!(family === "all" || Object.hasOwn(FAMILIES, family))) {
    throw new Error(`Unknown family: ${family}`);
  }
  for (const [path, text] of Object.entries(readTexts(uniqueFiles(), root))) {
    if (family !== "all" && readPatchDate(text)?.family !== family) {
      continue;
    }
    const next = bumpPatchDate(text, date);
    if (next !== text) {
      writeFileSync(`${root}${path}`, next);
      log(`bumped ${path}`);
    }
  }
  return 0;
}

function runPlan(rest, { log }) {
  const policy = JSON.parse(
    readFileSync(
      `${ROOT}.github/security/vulnerability-exceptions.json`,
      "utf8"
    )
  );
  const scans = rest.map((pair) => {
    // Split on the first "=" only: the path may contain more of them.
    const separator = pair.indexOf("=");
    const key = pair.slice(0, separator);
    const reportPath = pair.slice(separator + 1);
    const scope = releaseImages().get(key)?.scope;
    if (!(scope && reportPath)) {
      throw new Error(`Expected <image key>=<trivy report>, got ${pair}`);
    }
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    return { key, blocked: evaluate(report, policy, scope).blocked };
  });
  log(JSON.stringify(planFixes(scans), null, 2));
  return 0;
}

function runFloors([planPath], { log, root }) {
  const plan = JSON.parse(readFileSync(planPath, "utf8"));
  const known = new Set(uniqueFiles());
  const byFile = new Map();
  for (const floor of plan.floors ?? []) {
    if (!known.has(floor.dockerfile)) {
      throw new Error(`Not a release Dockerfile: ${floor.dockerfile}`);
    }
    byFile.set(floor.dockerfile, [
      ...(byFile.get(floor.dockerfile) ?? []),
      floor,
    ]);
  }
  for (const [path, floors] of byFile) {
    const before = readFileSync(`${root}${path}`, "utf8");
    const { text, raised, missing } = raiseFloors(before, floors);
    if (text !== before) {
      writeFileSync(`${root}${path}`, text);
    }
    for (const item of raised) {
      log(`raised ${path}: ${item}`);
    }
    for (const name of missing) {
      log(`no floor in ${path} for ${name}`);
    }
  }
  return 0;
}

function runTargets([mode, ...values], { log, env }) {
  if (!(mode === "tags" || mode === "digests")) {
    throw new Error("Usage: targets tags <tag>... | targets digests <list>");
  }
  const targets = scanTargets({
    owner: env.GITHUB_REPOSITORY_OWNER,
    repository: env.GITHUB_REPOSITORY,
    ...(mode === "tags" ? { tags: values } : { digests: values.join(" ") }),
  });
  if (targets.length === 0) {
    throw new Error("No images to scan");
  }
  const json = JSON.stringify(targets);
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `targets=${json}\n`);
  }
  log(json);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
