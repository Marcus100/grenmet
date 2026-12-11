import assert from "node:assert/strict";
import test from "node:test";
import { newestChecks } from "./newest-checks.mjs";

test("the latest start time wins, whatever the list order", () => {
  const a = { name: "x", startedAt: "2026-12-11T10:00:00Z", tag: "old" };
  const b = { name: "x", startedAt: "2026-12-11T10:05:00Z", tag: "new" };
  assert.equal(newestChecks([a, b])[0].tag, "new");
  assert.equal(newestChecks([b, a])[0].tag, "new");
});

test("REST runs use started_at, then the higher id", () => {
  const first = { id: 1, name: "x", started_at: "2026-12-11T10:00:00Z" };
  const second = { id: 2, name: "x", started_at: "2026-12-11T10:00:00Z" };
  assert.equal(newestChecks([second, first])[0].id, 2);
  assert.equal(
    newestChecks([
      { id: 9, name: "x" },
      { id: 3, name: "x" },
    ])[0].id,
    9
  );
});

test("without times or ids the later entry wins; names stay separate", () => {
  const list = [
    { name: "a", tag: 1 },
    { name: "b", tag: 2 },
    { name: "a", tag: 3 },
  ];
  assert.deepEqual(
    newestChecks(list).map((c) => c.tag),
    [3, 2]
  );
});

test("a custom key keeps the same name in two workflows apart", () => {
  const list = [
    { name: "x", workflow: "A" },
    { name: "x", workflow: "B" },
  ];
  assert.equal(newestChecks(list, (c) => c.workflow + c.name).length, 2);
  assert.equal(newestChecks(list).length, 1);
});

test("status contexts are keyed by their context", () => {
  const list = [
    { context: "review", state: "FAILURE", createdAt: "2026-12-11T10:00:00Z" },
    { context: "review", state: "SUCCESS", createdAt: "2026-12-11T10:05:00Z" },
  ];
  assert.equal(newestChecks(list)[0].state, "SUCCESS");
});
