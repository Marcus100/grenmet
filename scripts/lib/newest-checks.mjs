// Several runs of one check can sit on the same head (a rerun, a label event
// that cancelled the run before it, a re-trigger). Only the newest says anything
// about the head, so every reader of check runs judges that one (#3522).
//
// Works on the three shapes in use: `gh pr checks --json` and the GraphQL rollup
// (startedAt, completedAt, databaseId) and the REST check-runs API (started_at,
// completed_at, id). The newest is the latest start time; a tie goes to the
// higher run id, then to the later position in the list.

const NO_TIME = Number.NEGATIVE_INFINITY;

function timeOf(check) {
  const raw =
    check.startedAt ??
    check.started_at ??
    check.createdAt ??
    check.completedAt ??
    check.completed_at;
  const time = Date.parse(raw ?? "");
  return Number.isNaN(time) ? NO_TIME : time;
}

function idOf(check) {
  const id = Number(check.databaseId ?? check.id);
  return Number.isNaN(id) ? NO_TIME : id;
}

const defaultKey = (check) => check.name ?? check.context ?? "";

/** True when `candidate` is at least as new as `current` (a tie goes to the later). */
function newer(candidate, current) {
  const byTime = timeOf(candidate) - timeOf(current);
  if (byTime !== 0 && !Number.isNaN(byTime)) return byTime > 0;
  const byId = idOf(candidate) - idOf(current);
  if (byId !== 0 && !Number.isNaN(byId)) return byId > 0;
  return true;
}

/**
 * The newest run of each check, in the order the checks first appear.
 * `keyOf` names a check; the default is its name (or status context).
 */
export function newestChecks(checks, keyOf = defaultKey) {
  const newest = new Map();
  for (const check of checks) {
    const key = keyOf(check);
    const current = newest.get(key);
    if (current === undefined || newer(check, current)) newest.set(key, check);
  }
  return [...newest.values()];
}
