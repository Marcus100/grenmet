// biome-ignore-all lint/suspicious/noTemplateCurlyInString: verify literal Dev Containers substitution variables.
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(resolve(root, path), "utf8");
const config = JSON.parse(
  read(".devcontainer/devcontainer.json")
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n")
);
const projects = globSync(
  [
    "apps/web/*/package.json",
    "apps/pwa/*/package.json",
    "packages/*/package.json",
  ],
  { cwd: root }
)
  .map(dirname)
  .sort();
const required = [
  "node_modules",
  ".venv",
  ...projects.map((path) => `${path}/node_modules`),
  ".turbo",
  ...projects
    .filter(
      (path) => path.startsWith("apps/web/") || path.startsWith("apps/pwa/")
    )
    .map((path) => `${path}/.next`),
];

test("every workspace and Next cache has an isolated volume at both repository paths", () => {
  const targets = new Set();
  for (const relative of required) {
    const pair = ["/workspace", "${localWorkspaceFolder}"].map((base) => {
      const target = `${base}/${relative}`;
      const matches = config.mounts.filter((mount) =>
        mount.split(",").includes(`target=${target}`)
      );
      assert.equal(matches.length, 1, target);
      const fields = matches[0].split(",");
      assert.ok(fields.includes("type=volume"), target);
      assert.ok(fields.includes("volume-nocopy"), target);
      const source = fields.find((field) => field.startsWith("source="));
      assert.ok(
        source.includes("${devcontainerId}"),
        "separate container installations"
      );
      assert.ok(!targets.has(target), "unique mount targets");
      targets.add(target);
      return source;
    });
    assert.equal(
      pair[0],
      pair[1],
      "both aliases see the same container-only volume"
    );
  }
  assert.deepEqual(
    read(".devcontainer/dependency-volumes.txt").trim().split("\n").sort(),
    required.sort()
  );
});

test("bootstrap checks mounts before install and owns only image-declared volume roots", () => {
  assert.ok(
    config.postCreateCommand.indexOf("check-dependency-isolation.mjs") <
      config.postCreateCommand.indexOf("pnpm install --frozen-lockfile")
  );
  assert.ok(config.postStartCommand.includes("check-dependency-isolation.mjs"));
  assert.ok(
    config.initializeCommand[1].endsWith(
      "/.devcontainer/prepare-host-mountpoints.mjs"
    )
  );
  const setup = read(".devcontainer/prepare-dependencies.sh");
  assert.ok(setup.indexOf("mountpoint -q") < setup.indexOf("chown node:node"));
  assert.ok(setup.includes("/usr/local/share/grenmet-dependency-volumes.txt"));
  assert.ok(!setup.includes("chown -R"));
});

test("editor waits for Node and Python setup and uses declared SDKs", () => {
  assert.equal(config.waitFor, "postCreateCommand");
  assert.ok(
    config.postCreateCommand.includes("uv sync --frozen --package fast-back")
  );
  assert.ok(config.postCreateCommand.includes("pnpm exec turbo --version"));
  assert.ok(
    config.postCreateCommand.indexOf("check-dependency-isolation.mjs") <
      config.postCreateCommand.indexOf("uv sync")
  );
  assert.ok(
    config.customizations.vscode.extensions.includes(
      "TypeScriptTeam.native-preview"
    )
  );
  assert.equal(
    JSON.parse(read("apps/web/gaa-admin/package.json")).devDependencies
      .typescript,
    "catalog:"
  );
  assert.ok(
    read(".devcontainer/Dockerfile").includes(
      "UV_PYTHON_INSTALL_DIR=/opt/uv/python"
    )
  );
});

const CATALOG_TYPESCRIPT = /^ {2}typescript: "\^?(\d[\d.]*)"$/mu;

test("Zed formats with the repository's tools and the catalog TypeScript", () => {
  const zed = JSON.parse(
    read(".zed/settings.json")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("//"))
      .join("\n")
  );
  for (const language of ["JavaScript", "TypeScript", "TSX"]) {
    const settings = zed.languages[language];
    assert.equal(settings.formatter.language_server.name, "biome", language);
    assert.equal(settings.prettier.allowed, false, language);
    assert.ok(settings.language_servers.includes("!eslint"), language);
    assert.equal(settings.language_servers[0], "typescript-ls", language);
  }
  assert.equal(zed.languages.Python.formatter.language_server.name, "ruff");
  const catalog = read("pnpm-workspace.yaml").match(CATALOG_TYPESCRIPT);
  assert.ok(catalog, "default catalog pins typescript");
  assert.equal(
    zed.lsp["typescript-ls"].settings.package_version,
    catalog[1],
    "Zed's TypeScript matches the pnpm catalog"
  );
});
