// What the cleaner's phone keeps when there is no signal (ADR-0079, offline
// amendment): a scanned label, a visit to finish, a problem report. They wait in
// the pwa-kit work outbox (localStorage under `janitor.work.<user id>`, so it survives closing the app) and go out once, in
// order, when the connection returns. Photos are not queued yet (#2893).

import type { CleanerProblemPropertiesCategoryEnum } from "@barrelsgd/api-client";
import {
  isWorkJobExpired,
  type WorkJob,
  type WorkResult,
  webStorageWorkStore,
} from "@barrelsgd/pwa-kit/lib/work-outbox";
import { completeVisit, reportProblem, startVisit } from "@/lib/cleaner-api";
import type { Problem } from "@/lib/problems";
import type { JanitorSession } from "@/lib/session";

export type WorkPayload =
  | { readonly type: "scan"; readonly qrToken: string }
  | {
      readonly type: "complete";
      readonly visitId: string;
      readonly areaName: string;
    }
  | {
      readonly type: "report";
      readonly areaId: number;
      readonly areaName: string;
      readonly category: CleanerProblemPropertiesCategoryEnum;
      readonly description: string;
    };

export type WorkJobOf = WorkJob<WorkPayload>;

const STORAGE_PREFIX = "janitor.work.";

export function isWorkPayload(value: unknown): value is WorkPayload {
  if (typeof value !== "object" || value === null || !("type" in value)) {
    return false;
  }
  const v = value as Record<string, unknown>;
  switch (v.type) {
    case "scan":
      return typeof v.qrToken === "string";
    case "complete":
      return typeof v.visitId === "string" && typeof v.areaName === "string";
    case "report":
      return (
        typeof v.areaId === "number" &&
        typeof v.areaName === "string" &&
        typeof v.category === "string" &&
        typeof v.description === "string"
      );
    default:
      return false;
  }
}

export function localStorageOrNull(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** One storage key per person; `ownerId` is the opaque user id, never an email. */
export function workStore(ownerId: string, storage = localStorageOrNull()) {
  return webStorageWorkStore<WorkPayload>(
    `${STORAGE_PREFIX}${ownerId}`,
    storage,
    isWorkPayload
  );
}

/**
 * Wipes queued jobs on this phone: all of them on sign-out and session end, or
 * everyone's but `keepOwner` when a person signs in (a different person's
 * waiting work is never left behind).
 */
export function clearQueuedWork(
  storage = localStorageOrNull(),
  keepOwner?: string
): void {
  if (!storage) {
    return;
  }
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (
        key?.startsWith(STORAGE_PREFIX) &&
        key !== `${STORAGE_PREFIX}${keepOwner}`
      ) {
        keys.push(key);
      }
    }
    for (const key of keys) {
      storage.removeItem(key);
    }
  } catch {
    // A phone that refuses storage has nothing stored to wipe.
  }
}

/** Whether a failed call may be tried again later, or is the server's final answer. */
function decide(
  problem: Problem,
  refusals: readonly Problem["kind"][]
): WorkResult<WorkPayload> {
  return refusals.includes(problem.kind)
    ? { outcome: "rejected", code: problem.kind }
    : { outcome: "retry" };
}

/**
 * Sends one job as the signed-in cleaner. A label that is not recognised, an
 * area off the shift and a refused report are final; no connection, a busy
 * server and an ended session are tried again (an ended session wipes the queue).
 * A scan whose key the server knows returns the first visit (sent); an open
 * visit from another start is a refusal the cleaner reads.
 */
export function workSender(session: JanitorSession) {
  return async (job: WorkJobOf): Promise<WorkResult<WorkPayload>> => {
    const { payload } = job;
    if (payload.type === "scan") {
      // The job's key matches a start whose answer was lost, exactly.
      const outcome = await startVisit(session, payload.qrToken, job.key);
      if (outcome.ok) {
        return { outcome: "sent" };
      }
      return decide(outcome.problem, [
        "label-unknown",
        "not-on-shift",
        "visit-open",
        "forbidden",
      ]);
    }
    if (payload.type === "complete") {
      const outcome = await completeVisit(session, payload.visitId);
      return outcome.ok
        ? { outcome: "sent" }
        : decide(outcome.problem, ["forbidden", "visit-gone"]);
    }
    const outcome = await reportProblem(session, {
      areaId: payload.areaId,
      category: payload.category,
      description: payload.description,
      idempotencyKey: job.key,
    });
    return outcome.ok
      ? { outcome: "sent" }
      : decide(outcome.problem, [
          "not-on-shift",
          "report-invalid",
          "forbidden",
        ]);
  };
}

/** What a waiting job is, in words a cleaner reads. */
export function jobLabel(payload: WorkPayload): string {
  switch (payload.type) {
    case "scan":
      return "Area visit";
    case "complete":
      return `${payload.areaName} marked done`;
    case "report":
      return `Problem report, ${payload.areaName}`;
    default:
      return "Waiting";
  }
}

/** Why a job was refused, for the line under it. */
export function refusalMessage(code: string | undefined): string {
  switch (code) {
    case "label-unknown":
      return "The label was not recognised, so no visit was recorded.";
    case "not-on-shift":
      return "The area was not on your shift when this was sent.";
    case "visit-gone":
      return "That visit was no longer there, so it could not be marked done.";
    case "visit-open":
      return "You already had a visit open at this area, so no new one was recorded.";
    case "report-invalid":
      return "The report could not be sent.";
    default:
      return "This could not be sent.";
  }
}

/**
 * Drops expired jobs of every person from this phone and any key left empty, at
 * app start, so waiting work (area names, descriptions, label tokens) does not
 * sit on a shared phone for good. Unexpired jobs stay for their owner.
 */
export function purgeExpiredWork(
  now: Date,
  storage = localStorageOrNull()
): void {
  if (!storage) {
    return;
  }
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key?.startsWith(STORAGE_PREFIX)) {
        keys.push(key);
      }
    }
    for (const key of keys) {
      const parsed: unknown = JSON.parse(storage.getItem(key) ?? "[]");
      const kept = Array.isArray(parsed)
        ? parsed.filter(
            (job) =>
              typeof job === "object" &&
              job !== null &&
              !isWorkJobExpired(job as WorkJobOf, now)
          )
        : [];
      if (kept.length === 0) {
        storage.removeItem(key);
      } else if (kept.length !== (parsed as unknown[]).length) {
        storage.setItem(key, JSON.stringify(kept));
      }
    }
  } catch {
    // An unreadable key is wiped with the next sign-out.
  }
}
