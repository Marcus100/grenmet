import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

// #3426: anyone with Actions write can dispatch a workflow, so a free-text
// workflow_dispatch input must never reach a shell, docker or a URL unchecked.
// Every input is a `choice` or a `boolean`, or a string that is on the list below
// with the check that rejects a bad value (the pattern must exist in that file).
const ROOT = new URL("../../", import.meta.url);
const WORKFLOWS = new URL(".github/workflows/", ROOT);
const INPUTS_BLOCK =
  /^ {2}workflow_dispatch:\n {4}inputs:\n((?: {6,}.*\n|\n)*)/mu;
const INPUT_NAME = /^ {6}([\w-]+):\s*$/u;
const PINNED_DIGEST = /@sha256:[0-9a-f]{64}$/u;
const INPUT_TYPE = /^ {8}type:\s*(\S+)/u;

const VALIDATED_STRINGS = {
  "deploy.yml:image_tag": [
    "scripts/production/validate-ref.sh",
    /"\$INPUT_TAG" == "sha-\$GITHUB_SHA"/u,
  ],
  "deploy.yml:image_digests": [
    "scripts/ci/promote-images.mjs",
    /DIGEST\.test/u,
  ],
  "deploy.yml:backup_gate_override": [
    "scripts/production/core.sh",
    /DEPLOY_BACKUP_GATE_OVERRIDE:-\}" \| tr -d '\\r\\n' \| cut -c1-200/u,
  ],
  "deploy.yml:expected_current_sha": [
    "scripts/production/core.sh",
    /EXPECTED_CURRENT_SHA" =~ \^\[0-9a-f\]\{40\}\$/u,
  ],
  "dev-images.yml:sha": [
    ".github/workflows/dev-images.yml",
    /INPUT_SHA" =~ \^\[0-9a-f\]\{40\}\$/u,
  ],
  "draft-release.yml:tag": [
    ".github/workflows/draft-release.yml",
    /next-release-tag\.mjs --validate "\$TAG_OVERRIDE"/u,
  ],
  "restore-drill.yml:ref": [
    ".github/workflows/restore-drill.yml",
    /\[\[ "\$ref" =~ \^v\[0-9\]\+/u,
  ],
  // Used as a checkout ref only (no shell); the branch is read by the mirror plan.
  "mirror-base-images.yml:extra_ref": [
    ".github/workflows/mirror-base-images.yml",
    /ref: \$\{\{ inputs\.extra_ref \}\}/u,
  ],
  // Passed by environment variable to a script that refuses it when opening a test.
  "monitoring-provider.yml:incident_id": [
    "scripts/monitoring/alert_test.py",
    /Opening a test cannot take an incident ID/u,
  ],
  "postgres-major-upgrade.yml:confirm": [
    "scripts/production/postgres-major-upgrade.sh",
    /--environment \| --confirm\)/u,
  ],
};

function dispatchInputs(source) {
  const block = INPUTS_BLOCK.exec(source)?.[1];
  if (!block) {
    return [];
  }
  const inputs = [];
  for (const line of block.split("\n")) {
    const name = INPUT_NAME.exec(line)?.[1];
    if (name) {
      inputs.push({ name, type: "string" });
      continue;
    }
    const type = INPUT_TYPE.exec(line)?.[1];
    if (type && inputs.length > 0) {
      inputs.at(-1).type = type;
    }
  }
  return inputs;
}

const files = readdirSync(WORKFLOWS).filter((name) => name.endsWith(".yml"));

test("the scan finds the dispatch inputs it is meant to police", () => {
  const all = files.flatMap((file) =>
    dispatchInputs(readFileSync(new URL(file, WORKFLOWS), "utf8"))
  );
  assert.ok(all.length > 20, `only ${all.length} inputs found`);
  assert.ok(all.some(({ type }) => type === "choice"));
  assert.ok(all.some(({ type }) => type === "boolean"));
});

test("every workflow_dispatch input is a choice, a boolean or a listed validated string", () => {
  const seen = new Set();
  for (const file of files) {
    for (const { name, type } of dispatchInputs(
      readFileSync(new URL(file, WORKFLOWS), "utf8")
    )) {
      if (type === "choice" || type === "boolean") {
        continue;
      }
      const key = `${file}:${name}`;
      seen.add(key);
      const entry = VALIDATED_STRINGS[key];
      assert.ok(
        entry,
        `${key} is a free-text dispatch input; make it a choice or boolean, or validate it and list it here`
      );
      const [path, pattern] = entry;
      assert.match(
        readFileSync(new URL(path, ROOT), "utf8"),
        pattern,
        `${key}: the validation in ${path} is gone`
      );
    }
  }
  for (const key of Object.keys(VALIDATED_STRINGS)) {
    assert.ok(seen.has(key), `${key} is listed but no longer a string input`);
  }
});

test("restore-drill postgres_image is a choice of the pinned digests the script allows", () => {
  const workflow = readFileSync(
    new URL("restore-drill.yml", WORKFLOWS),
    "utf8"
  );
  const script = readFileSync(
    new URL("scripts/production/restore-drill.py", ROOT),
    "utf8"
  );
  const image = dispatchInputs(workflow).find(
    (i) => i.name === "postgres_image"
  );
  assert.equal(image?.type, "choice");
  const options = workflow
    .split("postgres_image:")[1]
    .split("api_check:")[0]
    .match(/^ {10}- "(.+)"$/gmu)
    .map((line) => line.replace(/^ +- "|"$/gu, ""));
  assert.ok(options.length >= 1);
  for (const option of options) {
    assert.match(option, PINNED_DIGEST, option);
    assert.ok(
      script.includes(`"${option}"`),
      `${option} is not in the script allowlist`
    );
  }
});
