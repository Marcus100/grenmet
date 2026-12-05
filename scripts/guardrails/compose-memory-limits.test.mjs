import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Issue #2657 (ADR-0073 phase 0): every deploy service has a memory limit, the
// database keeps enough memory and its OOM protection, and Node web apps cap
// their heap below the container limit.
const composePath = fileURLToPath(
  new URL("../../infra/docker/docker-compose.deploy.yml", import.meta.url)
);
const SERVICE_HEADER = /^ {2}([a-z][a-z0-9-]*):$/u;
const TOP_LEVEL = /^[a-z]/u;
const MEM_LIMIT = /^ {4}mem_limit: (\d+)([mg])$/mu;
const HEAP = /NODE_OPTIONS: --max-old-space-size=(\d+)/u;

function services() {
  const lines = readFileSync(composePath, "utf8").split("\n");
  const blocks = new Map();
  let inServices = false;
  let current = null;
  for (const line of lines) {
    if (TOP_LEVEL.test(line)) {
      inServices = line === "services:";
      current = null;
      continue;
    }
    const header = inServices ? SERVICE_HEADER.exec(line) : null;
    if (header) {
      current = header[1];
      blocks.set(current, []);
    } else if (current) {
      blocks.get(current).push(line);
    }
  }
  return new Map([...blocks].map(([name, body]) => [name, body.join("\n")]));
}

function limitMiB(body) {
  const match = MEM_LIMIT.exec(body);
  if (!match) {
    return null;
  }
  return Number(match[1]) * (match[2] === "g" ? 1024 : 1);
}

test("every deploy service has a mem_limit", () => {
  const all = services();
  assert.ok(all.size > 10, "expected the deploy services to be parsed");
  for (const [name, body] of all) {
    assert.ok(limitMiB(body), `${name} has no mem_limit`);
  }
});

test("db keeps at least 512m and its OOM protection", () => {
  const db = services().get("db");
  assert.ok(limitMiB(db) >= 512);
  assert.match(db, /oom_score_adj: -900/u);
});

test("Node web apps and the CMS cap their heap at most 75% of the limit", () => {
  const checked = [];
  for (const [name, body] of services()) {
    if (!(name.startsWith("web-") || name === "cms-migrate")) {
      continue;
    }
    const heap = HEAP.exec(body);
    assert.ok(heap, `${name} has no NODE_OPTIONS heap cap`);
    const limit = limitMiB(body);
    assert.ok(
      Number(heap[1]) * 4 <= limit * 3,
      `${name} heap ${heap[1]} MiB is over 75% of its ${limit} MiB limit`
    );
    checked.push(name);
  }
  assert.ok(checked.includes("web-cms"), "web-cms heap not checked");
  assert.ok(checked.includes("cms-migrate"), "cms-migrate heap not checked");
});

test("cms-migrate gets a larger heap than web-cms", () => {
  const all = services();
  const heapOf = (name) => Number(HEAP.exec(all.get(name))[1]);
  assert.equal(heapOf("cms-migrate"), 384);
  assert.equal(heapOf("web-cms"), 256);
});

test("redis caps memory without evicting queue data", () => {
  const redis = services().get("redis");
  assert.match(redis, /--maxmemory 96mb/u);
  assert.match(redis, /--maxmemory-policy noeviction/u);
  assert.match(redis, /--appendonly yes/u);
});
