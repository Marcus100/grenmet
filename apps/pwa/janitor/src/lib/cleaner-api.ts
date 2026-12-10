// The cleaner's own calls (`/janitorial/me/*`): today's shifts and visits,
// starting and finishing a visit, and reporting a problem. Every answer must
// match the generated schema before a screen shows it. Photos are not here yet:
// attaching one waits for the contractor's organisation (#2926).

import {
  type CleanerProblem,
  type CleanerProblemPropertiesCategoryEnum,
  type CleanerShift,
  type CleanerVisit,
  janitorialCompleteVisit,
  janitorialCompleteVisitResponseSchema,
  janitorialListMyShifts,
  janitorialListMyShiftsResponseSchema,
  janitorialListMyVisits,
  janitorialListMyVisitsResponseSchema,
  janitorialReportProblem,
  janitorialReportProblemResponseSchema,
  janitorialStartVisit,
  janitorialStartVisitResponseSchema,
} from "@barrelsgd/api-client";
import {
  failed,
  invalidResponse,
  isHttpError,
  type Outcome,
  problemOf,
} from "@/lib/problems";
import type { JanitorSession } from "@/lib/session";

const REQUEST_TIMEOUT_MS = 15_000;

export interface TodayData {
  readonly shifts: readonly CleanerShift[];
  readonly visits: readonly CleanerVisit[];
}

function signal(): AbortSignal {
  return AbortSignal.timeout(REQUEST_TIMEOUT_MS);
}

/** The phone's own calendar date as YYYY-MM-DD (the shift list takes a date). */
export function localDate(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Today's shifts with their areas, and today's visits (since local midnight). */
export async function loadToday(
  session: JanitorSession,
  today: string
): Promise<Outcome<TodayData>> {
  try {
    const [shifts, visits] = await Promise.all([
      session.call(async () => {
        const response = await janitorialListMyShifts({
          query: { from: today, to: today },
          signal: signal(),
        });
        return response.data;
      }),
      session.call(async () => {
        const response = await janitorialListMyVisits({ signal: signal() });
        return response.data;
      }),
    ]);
    const parsedShifts = janitorialListMyShiftsResponseSchema.safeParse(shifts);
    const parsedVisits = janitorialListMyVisitsResponseSchema.safeParse(visits);
    if (!(parsedShifts.success && parsedVisits.success)) {
      throw invalidResponse();
    }
    return {
      ok: true,
      value: { shifts: parsedShifts.data, visits: parsedVisits.data },
    };
  } catch (error) {
    return failed(error, "janitor-today");
  }
}

/** What a refused scan or report means for a cleaner, by the server's status. */
function scanProblem(error: unknown, area: string) {
  if (isHttpError(error)) {
    if (error.status === 422) {
      return { kind: "label-unknown" } as const;
    }
    if (error.status === 403) {
      return { kind: "not-on-shift" } as const;
    }
    if (error.status === 409) {
      return { kind: "visit-open" } as const;
    }
  }
  return problemOf(error, area);
}

/** What a refused report means: 403 is not on shift; a bad report is not a bad label. */
function reportFailure(error: unknown) {
  if (isHttpError(error)) {
    if (error.status === 403) {
      return { kind: "not-on-shift" } as const;
    }
    if ([400, 409, 422].includes(error.status)) {
      return { kind: "report-invalid" } as const;
    }
  }
  return problemOf(error, "janitor-problem");
}

/** Records a visit from a scanned label's token. */
export async function startVisit(
  session: JanitorSession,
  qrToken: string
): Promise<Outcome<CleanerVisit>> {
  try {
    const data = await session.call(async () => {
      const response = await janitorialStartVisit({
        body: { qrToken },
        signal: signal(),
      });
      return response.data;
    });
    const parsed = janitorialStartVisitResponseSchema.safeParse(data);
    if (!parsed.success) {
      throw invalidResponse();
    }
    return { ok: true, value: parsed.data };
  } catch (error) {
    return { ok: false, problem: scanProblem(error, "janitor-visit") };
  }
}

/** Marks a visit done. Repeating it returns the same record. */
export async function completeVisit(
  session: JanitorSession,
  visitId: string
): Promise<Outcome<CleanerVisit>> {
  try {
    const data = await session.call(async () => {
      const response = await janitorialCompleteVisit({
        path: { visit_id: visitId },
        signal: signal(),
      });
      return response.data;
    });
    const parsed = janitorialCompleteVisitResponseSchema.safeParse(data);
    if (!parsed.success) {
      throw invalidResponse();
    }
    return { ok: true, value: parsed.data };
  } catch (error) {
    return failed(error, "janitor-visit");
  }
}

/** Reports a problem in an area of a shift that is on now (no photo yet). */
export async function reportProblem(
  session: JanitorSession,
  report: {
    readonly areaId: number;
    readonly category: CleanerProblemPropertiesCategoryEnum;
    readonly description: string;
  }
): Promise<Outcome<CleanerProblem>> {
  try {
    const data = await session.call(async () => {
      const response = await janitorialReportProblem({
        body: report,
        signal: signal(),
      });
      return response.data;
    });
    const parsed = janitorialReportProblemResponseSchema.safeParse(data);
    if (!parsed.success) {
      throw invalidResponse();
    }
    return { ok: true, value: parsed.data };
  } catch (error) {
    return { ok: false, problem: reportFailure(error) };
  }
}
