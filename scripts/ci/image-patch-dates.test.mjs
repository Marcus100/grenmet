import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  bumpPatchDate,
  checkPatchDates,
  compareDebianVersions,
  firstFixedVersion,
  floorFor,
  isValidDate,
  osFamily,
  planFixes,
  raiseFloors,
  readPatchDate,
  releaseImages,
  run,
  scanTargets,
} from "./image-patch-dates.mjs";

const ROOT = new URL("../../", import.meta.url);
const CONTEXT = { owner: "barrelsgd", repository: "barrelsgd/grenmet" };
const MISSING_CONTEXT =
  /GITHUB_REPOSITORY_OWNER and GITHUB_REPOSITORY must be set/u;
const DIGEST = `sha256:${"ab".repeat(32)}`;
const WEB = [
  "FROM node:24-alpine AS base",
  "ARG ALPINE_PATCH_DATE=2026-11-07",
  "RUN apk upgrade --no-cache",
  "",
].join("\n");
const API = [
  "FROM python:3.14-slim-trixie",
  "ARG DEBIAN_PATCH_DATE=2026-11-08",
  "RUN apt-get update && apt-get upgrade -y",
  "",
].join("\n");

describe("patch dates", () => {
  it("reads the family and date", () => {
    assert.deepEqual(readPatchDate(WEB), {
      family: "alpine",
      date: "2026-11-07",
    });
    assert.deepEqual(readPatchDate(API), {
      family: "debian",
      date: "2026-11-08",
    });
    assert.equal(readPatchDate("FROM scratch\n"), null);
  });

  it("validates calendar dates", () => {
    assert.equal(isValidDate("2026-11-08"), true);
    assert.equal(isValidDate("2026-02-30"), false);
    assert.equal(isValidDate("2026-11-8"), false);
  });

  it("bumps forward only and changes nothing else", () => {
    const next = bumpPatchDate(WEB, "2026-11-09");
    assert.equal(next, WEB.replace("2026-11-07", "2026-11-09"));
    assert.equal(bumpPatchDate(WEB, "2026-11-01"), WEB);
    assert.equal(bumpPatchDate(WEB, "2026-11-07"), WEB);
    assert.throws(() => bumpPatchDate(WEB, "tomorrow"), {
      message: "Invalid patch date: tomorrow",
    });
    assert.throws(() => bumpPatchDate("FROM scratch\n", "2026-11-09"));
  });

  it("refuses to bump from a garbage current date instead of doing nothing", () => {
    for (const bad of ["tomorrow", "2026-13-01", "9999-99-99x"]) {
      assert.throws(
        () => bumpPatchDate(WEB.replace("2026-11-07", bad), "2026-11-09"),
        { message: `Invalid current patch date: ${bad}` }
      );
    }
  });

  it("reports missing ARGs, bad dates and families that disagree", () => {
    assert.deepEqual(
      checkPatchDates({
        "a/Dockerfile": WEB,
        "b/Dockerfile": WEB.replace("2026-11-07", "2026-11-09"),
        "c/Dockerfile": "FROM scratch\n",
        "d/Dockerfile": API.replace("2026-11-08", "2026-13-01"),
      }),
      [
        "c/Dockerfile: no ALPINE_PATCH_DATE or DEBIAN_PATCH_DATE ARG",
        "d/Dockerfile: invalid patch date 2026-13-01",
        "alpine Dockerfiles disagree on the patch date: 2026-11-07, 2026-11-09",
      ]
    );
  });

  it("every release Dockerfile in the repository carries a consistent patch date", () => {
    const texts = Object.fromEntries(
      [...new Set([...releaseImages().values()].map((i) => i.dockerfile))].map(
        (path) => [path, readFileSync(new URL(path, ROOT), "utf8")]
      )
    );
    assert.deepEqual(checkPatchDates(texts), []);
    assert.equal(
      readPatchDate(texts["apps/api/fastapi/Dockerfile.prod"]).family,
      "debian"
    );
  });
});

describe("planFixes", () => {
  it("maps release images to their Dockerfile and scan scope", () => {
    const images = releaseImages();
    assert.deepEqual(images.get("api"), {
      dockerfile: "apps/api/fastapi/Dockerfile.prod",
      scope: "apps/api/fastapi/Dockerfile.prod#runtime",
    });
    assert.deepEqual(images.get("web-cms-migrate"), {
      dockerfile: "apps/web/cms/Dockerfile",
      scope: "apps/web/cms/Dockerfile#migrate",
    });
  });

  it("recognises OS package targets only", () => {
    assert.equal(osFamily("ghcr.io/x/web-gms:dev (alpine 3.22.2)"), "alpine");
    assert.equal(osFamily("ghcr.io/x/api:dev (debian 13.1)"), "debian");
    assert.equal(osFamily("app/node_modules/next/package.json"), null);
    assert.equal(osFamily(undefined), null);
  });

  it("bumps each Dockerfile with an OS finding once and keeps the rest for a person", () => {
    const os = (target) => ({
      vulnerability: "CVE-1",
      package: "musl",
      target,
    });
    const plan = planFixes([
      { key: "web-cms", blocked: [os("x (alpine 3.22.2)")] },
      { key: "web-cms-migrate", blocked: [os("y (alpine 3.22.2)")] },
      { key: "api", blocked: [os("z (debian 13.1)")] },
      {
        key: "web-gms",
        blocked: [{ vulnerability: "CVE-2", package: "next", target: "n" }],
      },
      { key: "web-unknown", blocked: [os("w (alpine 3.22.2)")] },
      { key: "web-auth", blocked: [] },
    ]);
    assert.deepEqual(plan.bump, [
      "apps/api/fastapi/Dockerfile.prod",
      "apps/web/cms/Dockerfile",
    ]);
    assert.deepEqual(
      plan.unfixable.map((item) => [item.key, item.package]),
      [
        ["web-gms", "next"],
        ["web-unknown", "musl"],
      ]
    );
  });
});

describe("scanTargets", () => {
  it("scans every release image at each tag with its exception scope", () => {
    const targets = scanTargets({ ...CONTEXT, tags: ["dev", "latest"] });
    assert.equal(targets.length, releaseImages().size * 2);
    assert.deepEqual(targets[0], {
      key: "api",
      ref: "ghcr.io/barrelsgd/grenmet:dev",
      scope: "apps/api/fastapi/Dockerfile.prod#runtime",
      name: "api-dev",
    });
    const migrate = targets.find(
      (item) => item.key === "web-cms-migrate" && item.name.endsWith("latest")
    );
    assert.equal(
      migrate.ref,
      "ghcr.io/barrelsgd/barrelsgd-web-cms-migrate:latest"
    );
    assert.equal(migrate.scope, "apps/web/cms/Dockerfile#migrate");
    assert.equal(
      new Set(targets.map((item) => item.name)).size,
      targets.length
    );
  });

  it("maps promoted digests back to their image", () => {
    const targets = scanTargets({
      ...CONTEXT,
      digests: `ghcr.io/barrelsgd/barrelsgd-web-gms@${DIGEST} ghcr.io/barrelsgd/grenmet@${DIGEST}`,
    });
    assert.deepEqual(
      targets.map((item) => [item.key, item.ref, item.name]),
      [
        [
          "web-gms",
          `ghcr.io/barrelsgd/barrelsgd-web-gms@${DIGEST}`,
          "web-gms-abababababab",
        ],
        ["api", `ghcr.io/barrelsgd/grenmet@${DIGEST}`, "api-abababababab"],
      ]
    );
  });

  it("refuses unknown repositories, bad digests and bad tags", () => {
    assert.throws(
      () => scanTargets({ ...CONTEXT, digests: `ghcr.io/other/x@${DIGEST}` }),
      { message: "Digest for an unknown repository: ghcr.io/other/x" }
    );
    assert.throws(() =>
      scanTargets({
        ...CONTEXT,
        digests: "ghcr.io/barrelsgd/grenmet@sha256:short",
      })
    );
    assert.throws(() => scanTargets({ ...CONTEXT, tags: ["bad tag"] }), {
      message: "Invalid tag: bad tag",
    });
  });

  it("names the missing variables when the repository context is unset", () => {
    assert.throws(() => scanTargets({ tags: ["dev"] }), {
      message: MISSING_CONTEXT,
    });
    assert.throws(
      () => run(["targets", "tags", "dev"], { log: () => undefined, env: {} }),
      { message: MISSING_CONTEXT }
    );
  });

  it("plan reads a report path that contains an equals sign", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "patch-plan-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const report = join(directory, "a=b.json");
    writeFileSync(
      report,
      JSON.stringify({
        SchemaVersion: 2,
        ArtifactType: "container_image",
        Results: [
          {
            Target: "x (alpine 3.22.2)",
            Type: "alpine",
            Vulnerabilities: [
              {
                VulnerabilityID: "CVE-1",
                PkgName: "musl",
                InstalledVersion: "1",
                FixedVersion: "2",
                Severity: "HIGH",
              },
            ],
          },
        ],
      })
    );
    const lines = [];
    run(["plan", `web-gms=${report}`], { log: (line) => lines.push(line) });
    assert.deepEqual(JSON.parse(lines[0]).bump, ["apps/web/gms/Dockerfile"]);
  });

  it("the targets command prints the matrix and refuses an empty one", () => {
    const lines = [];
    const env = {
      GITHUB_REPOSITORY_OWNER: CONTEXT.owner,
      GITHUB_REPOSITORY: CONTEXT.repository,
    };
    const log = (line) => lines.push(line);
    assert.equal(run(["targets", "tags", "staging"], { log, env }), 0);
    assert.equal(
      JSON.parse(lines[0])[0].ref,
      "ghcr.io/barrelsgd/grenmet:staging"
    );
    assert.throws(() => run(["targets", "digests"], { log, env }), {
      message: "No images to scan",
    });
  });
});

const VERSION_FIELD = "$" + "{Version}";
const floorLine = (pkg, version) =>
  `    && dpkg --compare-versions "$(dpkg-query -W -f='${VERSION_FIELD}' ${pkg})" ge '${version}' \\`;
const FLOORED = [
  "ARG DEBIAN_PATCH_DATE=2026-11-25",
  "RUN apt-get upgrade -y \\",
  floorLine("libssl3t64", "3.5.7-1~deb13u3"),
  floorLine("zlib1g", "1:1.3.dfsg+really1.3.1-1+deb13u1"),
  "    && apt-get clean",
  "",
].join("\n");
const INVALID_FLOOR = /Invalid floor/u;
const RAISED_SSL = /libssl3t64\)" ge '3\.5\.10-1~deb13u1'/u;
const KEPT_ZLIB = /zlib1g\)" ge '1:1\.3\.dfsg\+really1\.3\.1-1\+deb13u1'/u;

describe("version floors (issue #2622)", () => {
  it("orders versions the way dpkg does", () => {
    assert.ok(compareDebianVersions("3.5.10-1~deb13u1", "3.5.9-1") > 0);
    assert.ok(compareDebianVersions("3.5.10-1~deb13u1", "3.5.10-1") < 0);
    assert.ok(compareDebianVersions("1.0~rc1", "1.0") < 0);
    assert.ok(compareDebianVersions("1:1.0", "2.0") > 0);
    assert.ok(compareDebianVersions("1.0a", "1.0+") < 0);
    assert.equal(
      compareDebianVersions("2.9.0-1~deb13u1", "2.9.0-1~deb13u1"),
      0
    );
  });

  it("takes the first well-formed fixed version only", () => {
    assert.equal(
      firstFixedVersion("3.5.10-1~deb13u1, 3.6.0-1"),
      "3.5.10-1~deb13u1"
    );
    assert.equal(firstFixedVersion("1.0' && curl evil"), null);
    assert.equal(firstFixedVersion(undefined), null);
  });

  it("turns Debian findings into one floor per package, highest fix wins", () => {
    const finding = (pkg, fixed, target = "api (debian 13.1)") => ({
      vulnerability: "CVE-1",
      package: pkg,
      installedVersion: "3.5.7-1~deb13u3",
      fixedVersion: fixed,
      target,
    });
    const plan = planFixes([
      {
        key: "api",
        blocked: [
          finding("libssl3t64", "3.5.10-1~deb13u1"),
          finding("libssl3t64", "3.5.9-1~deb13u1"),
          finding("openssl", "3.5.10-1~deb13u1"),
        ],
      },
      {
        key: "web-gms",
        blocked: [finding("musl", "1.2.5-r1", "x (alpine 3.22.2)")],
      },
    ]);
    assert.deepEqual(plan.floors, [
      {
        dockerfile: "apps/api/fastapi/Dockerfile.prod",
        package: "libssl3t64",
        version: "3.5.10-1~deb13u1",
      },
      {
        dockerfile: "apps/api/fastapi/Dockerfile.prod",
        package: "openssl",
        version: "3.5.10-1~deb13u1",
      },
    ]);
    assert.deepEqual(plan.bump, [
      "apps/api/fastapi/Dockerfile.prod",
      "apps/web/gms/Dockerfile",
    ]);
  });

  it("raises an existing floor, never lowers one, and lists packages with none", () => {
    const result = raiseFloors(FLOORED, [
      { package: "libssl3t64", version: "3.5.10-1~deb13u1" },
      { package: "zlib1g", version: "1.3" },
      { package: "openssl", version: "3.5.10-1~deb13u1" },
    ]);
    assert.match(result.text, RAISED_SSL);
    assert.match(result.text, KEPT_ZLIB);
    assert.deepEqual(result.raised, [
      "libssl3t64 3.5.7-1~deb13u3 -> 3.5.10-1~deb13u1",
    ]);
    assert.deepEqual(result.missing, ["openssl"]);
    assert.throws(() =>
      raiseFloors(FLOORED, [{ package: "x", version: "1' ; rm" }])
    );
  });

  it("every floor line in the API Dockerfile is readable", () => {
    const text = readFileSync(
      new URL("apps/api/fastapi/Dockerfile.prod", ROOT),
      "utf8"
    );
    const result = raiseFloors(text, [{ package: "libssl3t64", version: "0" }]);
    assert.deepEqual(result.missing, []);
    assert.equal(result.text, text);
  });

  it("refuses an absurd floor: other epoch, or not newer than installed", () => {
    const base = { package: "libssl3t64", installedVersion: "3.5.9-1" };
    assert.deepEqual(floorFor({ ...base, fixedVersion: "3.5.10-1" }), {
      package: "libssl3t64",
      version: "3.5.10-1",
    });
    assert.equal(floorFor({ ...base, fixedVersion: "9:3.5.10-1" }), null);
    assert.equal(floorFor({ ...base, fixedVersion: "3.5.9-1" }), null);
    assert.equal(floorFor({ ...base, fixedVersion: "3.5.8-1" }), null);
    assert.equal(
      floorFor({ ...base, installedVersion: undefined, fixedVersion: "3.6" }),
      null
    );
  });

  it("edits the Dockerfiles under IMAGE_PATCH_ROOT, not its own checkout", (t) => {
    const directory = mkdtempSync(join(tmpdir(), "patch-root-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const api = "apps/api/fastapi/Dockerfile.prod";
    mkdirSync(join(directory, "apps/api/fastapi"), { recursive: true });
    writeFileSync(join(directory, api), FLOORED);
    const plan = join(directory, "plan.json");
    writeFileSync(
      plan,
      JSON.stringify({
        floors: [
          {
            dockerfile: api,
            package: "libssl3t64",
            version: "3.5.10-1~deb13u1",
          },
        ],
      })
    );
    const lines = [];
    const env = { IMAGE_PATCH_ROOT: directory };
    run(["floors", plan], { log: (line) => lines.push(line), env });
    assert.match(readFileSync(join(directory, api), "utf8"), RAISED_SSL);
    assert.deepEqual(lines, [
      `raised ${api}: libssl3t64 3.5.7-1~deb13u3 -> 3.5.10-1~deb13u1`,
    ]);
    const own = readFileSync(new URL(api, ROOT), "utf8");
    assert.ok(!own.includes("3.5.7-1~deb13u3"));
    assert.throws(() =>
      run(["floors", join(directory, "missing.json")], {
        log: () => undefined,
        env,
      })
    );
  });

  it("treats a backslash or other regex characters in a name as data", () => {
    for (const name of ["libssl3t64\\", "lib.*", "a\\)"]) {
      assert.throws(
        () => raiseFloors(FLOORED, [{ package: name, version: "9" }]),
        {
          message: INVALID_FLOOR,
        }
      );
    }
    // A dot in a real name matches only itself, not any character.
    const text = FLOORED.replace("zlib1g)", "libx.y)");
    const result = raiseFloors(text, [{ package: "libxzy", version: "9" }]);
    assert.deepEqual(result.missing, ["libxzy"]);
    assert.equal(result.text, text);
  });
});
