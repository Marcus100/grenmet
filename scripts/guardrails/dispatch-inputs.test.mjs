import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

// #3426: anyone with Actions write can dispatch a workflow, so a free-text
// workflow_dispatch input must never reach a shell, docker or a URL unchecked.
// Every input is a `choice` or a `boolean`, or a string that is on the list below
// with the check that rejects a bad value (the pattern must exist in that file).
const ROOT = new URL("../../", import.meta.url);
const WORKFLOWS = new URL(".github/workflows/", ROOT);
const PINNED_DIGEST = /@sha256:[0-9a-f]{64}$/u;
const YAML_FILE = /\.ya?ml$/u;
const NEWLINE = /\r?\n/u;
const TRAILING_COMMENT = /\s+#.*$/u;
const LOOSE_INPUTS_KEY = /^ {4}inputs:\s*$/u;
const INPUT_NAME = /^ {6}([\w-]+):\s*$/u;
const INPUT_TYPE = /^ {8}type:\s*(\S+)\s*$/u;
const INDENT = /^( *)\S/u;
const NONE_PARSED = /none were parsed|unrecognised/u;
const QUOTES = /^["']|["']$/gu;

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
  // A plain branch that exists on origin; its plan may add no new source repository.
  "mirror-base-images.yml:extra_ref": [
    ".github/workflows/mirror-base-images.yml",
    /extra_ref must be a plain branch name/u,
  ],
  // Passed by environment variable to a script that refuses it when opening a test.
  "monitoring-provider.yml:incident_id": [
    "scripts/monitoring/alert_test.py",
    /Opening a test cannot take an incident ID/u,
  ],
  "postgres-major-upgrade.yml:confirm": [
    "scripts/production/postgres-major-upgrade.sh",
    /\[\[ "\$confirm" == "\$environment" \]\]/u,
  ],
};

// Any spelling of the key other than the plain block one: quoted, a space before
// the colon, or flow style under `on:`.
const ODD_DISPATCH =
  /^\s*(?:-\s*)?(?:["']workflow_dispatch["']\s*:|workflow_dispatch\s+:)/u;
const FLOW_ON = /^["']?on["']?\s*:\s*[{[].*workflow_dispatch.*\{/u;
const QUOTE_START = /^[^:]+:\s*(["'])(?:(?!\1).)*$/u;
const SPELLING = /spelling/u;
const DISPATCH_ANY = /^( *)workflow_dispatch:(.*)$/u;
const PROPERTY = /^ {8}[\w-]+:(\s.*)?$/u;
const EMPTY_VALUE = /^\s*(\{\s*\}|null|~)?\s*$/u;

// Reads the inputs of the first workflow_dispatch block and throws on anything it
// does not understand, so a workflow cannot hide an input from the guardrail with
// flow style, other indentation or quoted names.
export function dispatchInputs(source) {
  const lines = source
    .split(NEWLINE)
    .map((line) => line.replace(TRAILING_COMMENT, ""))
    .filter((line) => line.trim() !== "" && !line.trimStart().startsWith("#"));
  for (const line of lines) {
    if (ODD_DISPATCH.test(line) || FLOW_ON.test(line)) {
      assert.fail(`unsupported workflow_dispatch spelling: ${line.trim()}`);
    }
  }
  const start = lines.findIndex((line) => DISPATCH_ANY.test(line));
  if (start === -1) {
    return [];
  }
  const [, lead, rest] = DISPATCH_ANY.exec(lines[start]);
  assert.equal(lead.length, 2, "workflow_dispatch must be indented 2 spaces");
  if (!EMPTY_VALUE.test(rest)) {
    assert.fail(`workflow_dispatch must use block style, got: ${rest.trim()}`);
  }
  const inputs = [];
  let inInputs = false;
  let openQuote = "";
  for (const line of lines.slice(start + 1)) {
    if (openQuote) {
      // Inside a quoted multi-line value: its text is not YAML structure.
      if (line.includes(openQuote)) {
        openQuote = "";
      }
      continue;
    }
    const indent = INDENT.exec(line)?.[1].length ?? 0;
    if (indent <= 2) {
      break;
    }
    if (indent === 4) {
      assert.match(line, LOOSE_INPUTS_KEY, `unrecognised line: ${line}`);
      inInputs = true;
      continue;
    }
    assert.ok(inInputs, `unrecognised line: ${line}`);
    if (indent === 6) {
      const name = INPUT_NAME.exec(line)?.[1];
      assert.ok(name, `unrecognised input line: ${line}`);
      inputs.push({ name, type: "string" });
    } else if (indent === 8) {
      assert.match(line, PROPERTY, `unrecognised input property: ${line}`);
      openQuote = QUOTE_START.exec(line)?.[1] ?? "";
      const type = INPUT_TYPE.exec(line)?.[1];
      if (type) {
        inputs.at(-1).type = type.replace(QUOTES, "");
      }
    } else {
      assert.ok(indent >= 10, `unexpected indentation: ${line}`);
    }
  }
  assert.ok(
    !inInputs || inputs.length > 0,
    "workflow_dispatch declares inputs but none were parsed"
  );
  return inputs;
}

const files = readdirSync(WORKFLOWS).filter((name) => YAML_FILE.test(name));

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

test("the parser reads comments, CRLF and trailing comments on input names", () => {
  const source = [
    "on:",
    "  workflow_dispatch: # manual",
    "    # a comment line",
    "    inputs:",
    "      free: # note",
    "        description: x",
    "      pick: # note",
    "        type: choice # kind",
    "      flag:",
    "        type: boolean",
    "  push:",
    "    inputs:",
    "      other:",
    "",
  ].join("\r\n");
  assert.deepEqual(dispatchInputs(source), [
    { name: "free", type: "string" },
    { name: "pick", type: "choice" },
    { name: "flag", type: "boolean" },
  ]);
});

test("the parser fails when inputs are declared but none parse", () => {
  assert.throws(
    () =>
      dispatchInputs(
        "on:\n  workflow_dispatch:\n    inputs:\n      'quoted': {}\n"
      ),
    NONE_PARSED
  );
  assert.throws(
    () => dispatchInputs("on:\n  workflow_dispatch:\n    inputs:\n"),
    NONE_PARSED
  );
  assert.deepEqual(dispatchInputs("on:\n  workflow_dispatch:\n"), []);
});

test("the parser throws on flow style, other indentation and quoted names", () => {
  const cases = [
    "on:\n  workflow_dispatch: { inputs: { a: { type: string } } }\n",
    "on:\n    workflow_dispatch:\n      inputs:\n        a:\n          type: string\n",
    "on:\n  workflow_dispatch:\n      inputs:\n        a:\n          type: string\n",
    'on:\n  workflow_dispatch:\n    inputs:\n      "a":\n        type: string\n',
    "on:\n  workflow_dispatch:\n    inputs:\n      a: { type: string }\n",
    "on:\n  workflow_dispatch:\n    inputs: { a: { type: string } }\n",
    "on:\n  workflow_dispatch:\n    inputs:\n      a:\n         type: string\n",
  ];
  for (const source of cases) {
    assert.throws(() => dispatchInputs(source), source);
  }
  assert.deepEqual(dispatchInputs("on:\n  workflow_dispatch: {}\n"), []);
});

test("the parser refuses other spellings of the key and skips quoted multi-line text", () => {
  for (const key of [
    '  "workflow_dispatch":',
    "  'workflow_dispatch':",
    "  workflow_dispatch :",
  ]) {
    assert.throws(
      () =>
        dispatchInputs(
          `on:\n${key}\n    inputs:\n      a:\n        type: string\n`
        ),
      SPELLING
    );
  }
  assert.throws(
    () => dispatchInputs("on: { workflow_dispatch: { inputs: { a: {} } } }\n"),
    SPELLING
  );
  const quoted = [
    "on:",
    "  workflow_dispatch:",
    "    inputs:",
    "      a:",
    '        description: "first line',
    "        type: choice",
    '        end"',
    "        type: boolean",
    "",
  ].join("\n");
  assert.deepEqual(dispatchInputs(quoted), [{ name: "a", type: "boolean" }]);
});

// Inputs reach scripts through env: only, never inside a run: block, where an
// expression is substituted into the shell text before it runs.
const RUN_LINE = /^(\s*)(?:-\s+)?run:\s*(.*)$/u;
const BLOCK_SCALAR = /^[|>][+-]?\d*$/u;
const INPUT_EXPRESSION =
  /\$\{\{[^}]*\b(?:github\.event\.inputs|inputs)\b[^}]*\}\}|github\.event\.inputs/u;

export function runBlocks(source) {
  const lines = source.split(NEWLINE);
  const blocks = [];
  for (const [index, line] of lines.entries()) {
    const match = RUN_LINE.exec(line);
    if (!match) {
      continue;
    }
    const indent = match[1].length + (line.trimStart().startsWith("-") ? 2 : 0);
    const body = [match[2]];
    if (BLOCK_SCALAR.test(match[2].trim())) {
      for (const next of lines.slice(index + 1)) {
        const nextIndent = INDENT.exec(next)?.[1].length ?? 0;
        if (next.trim() !== "" && nextIndent <= indent) {
          break;
        }
        body.push(next);
      }
    }
    blocks.push(body.join("\n"));
  }
  return blocks;
}

test("no run: block interpolates an inputs expression", () => {
  const sources = files.map((file) => [
    file,
    readFileSync(new URL(file, WORKFLOWS), "utf8"),
  ]);
  const actions = new URL(".github/actions/", ROOT);
  for (const dir of readdirSync(actions)) {
    for (const name of ["action.yml", "action.yaml"]) {
      try {
        sources.push([
          `actions/${dir}/${name}`,
          readFileSync(new URL(`${dir}/${name}`, actions), "utf8"),
        ]);
      } catch {
        // No file under this spelling.
      }
    }
  }
  assert.ok(sources.length > 30);
  for (const [file, source] of sources) {
    for (const block of runBlocks(source)) {
      assert.doesNotMatch(
        block,
        INPUT_EXPRESSION,
        `${file}: pass it through env:`
      );
    }
  }
});

test("the run-block scan sees an inputs expression", () => {
  const bad =
    "steps:\n  - run: |\n      echo $" + "{{ inputs.x }}\n  - run: echo ok\n";
  assert.equal(runBlocks(bad).length, 2);
  assert.match(runBlocks(bad)[0], INPUT_EXPRESSION);
  assert.doesNotMatch(runBlocks(bad)[1], INPUT_EXPRESSION);
});
