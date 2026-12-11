"use client";

import type { CleanerShift, CleanerVisit } from "@barrelsgd/api-client";
import { InstallHint } from "@barrelsgd/pwa-kit/components/install-hint";
import { markInstallValue } from "@barrelsgd/pwa-kit/lib/install-state";
import { useCallback, useEffect, useRef, useState } from "react";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/buttons";
import { MyReports } from "@/components/my-reports";
import { ProblemForm } from "@/components/problem-form";
import { ScanPanel } from "@/components/scan-panel";
import {
  clockIn,
  completeVisit,
  loadToday,
  reportProblem,
  shiftIsOn,
  startVisit,
  type TodayData,
} from "@/lib/cleaner-api";
import { type Problem, problemMessage } from "@/lib/problems";
import type { JanitorSession } from "@/lib/session";

type Load =
  | { readonly name: "loading" }
  | { readonly name: "failed"; readonly problem: Problem }
  | { readonly name: "ready"; readonly data: TodayData };

type Panel = "none" | "scan" | "problem" | "reports";

function visitFor(
  visits: readonly CleanerVisit[],
  shift: CleanerShift,
  areaId: number
): CleanerVisit | undefined {
  // Do not rely on the API's order: an open visit first, then the newest.
  const mine = visits.filter(
    (visit) => visit.shiftAssignmentId === shift.id && visit.areaId === areaId
  );
  const open = mine.filter((visit) => !visit.completedAt);
  const pool = open.length > 0 ? open : mine;
  return pool.reduce<CleanerVisit | undefined>(
    (best, visit) =>
      best === undefined ||
      Date.parse(visit.startedAt) > Date.parse(best.startedAt)
        ? visit
        : best,
    undefined
  );
}

/**
 * Open visits whose shift or area is not on screen (an old visit left open, or
 * an area taken off the zone). The visit
 * itself names the area, so it can always be shown and marked done.
 */
function orphans(data: TodayData): CleanerVisit[] {
  // Compare shift and area together: a visit at an area taken off its shift's
  // zone has no row on screen, so it must be listed here.
  const shown = new Set(
    data.shifts.flatMap((shift) =>
      shift.areas.map((area) => `${shift.id}:${area.id}`)
    )
  );
  return data.visits.filter(
    (visit) =>
      !(
        visit.completedAt ||
        shown.has(`${visit.shiftAssignmentId}:${visit.areaId}`)
      )
  );
}

/** Areas a problem can be reported against: those on today's shifts. */
function reportableAreas(data: TodayData) {
  return data.shifts.flatMap((shift) => shift.areas);
}

/** A shift's clock-in: a live region that is always mounted, the button and any refusal. */
function ClockInRow(props: {
  readonly clockedIn: boolean;
  readonly disabled: boolean;
  readonly onClockIn: () => void;
  readonly open: boolean;
  readonly pending: boolean;
  readonly problem: Problem | null;
  readonly shiftName: string;
}) {
  return (
    <>
      <p className="text-lg font-semibold" role="status">
        {props.clockedIn ? "You are clocked in." : null}
      </p>
      {!props.clockedIn && props.open ? (
        <button
          aria-label={`Clock in, ${props.shiftName}`}
          className={PRIMARY_BUTTON}
          disabled={props.disabled}
          onClick={props.onClockIn}
          type="button"
        >
          {props.pending ? "Clocking in…" : "Clock in"}
        </button>
      ) : null}
      {props.problem ? (
        <p className="text-pwa-bad text-lg" role="alert">
          {problemMessage(props.problem)}
        </p>
      ) : null}
    </>
  );
}

/**
 * Today: the signed-in cleaner's shifts and areas, scanning an area's label to
 * record a visit, and reporting a problem. Online only; nothing is stored on the
 * phone. A failed load says so with "Try again" and never shows sample data.
 */
export function TodayTab(props: {
  readonly now?: () => Date;
  readonly session: JanitorSession;
}) {
  const { session } = props;
  const clock = props.now;
  const [load, setLoad] = useState<Load>({ name: "loading" });
  const [panel, setPanel] = useState<Panel>("none");
  const [scanning, setScanning] = useState(false);
  const [scanProblem, setScanProblem] = useState<Problem | null>(null);
  const [doneId, setDoneId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionProblem, setActionProblem] = useState<Problem | null>(null);
  const [clockedIn, setClockedIn] = useState<ReadonlySet<string>>(new Set());
  const [clockingId, setClockingId] = useState<string | null>(null);
  const [clockProblem, setClockProblem] = useState<{
    readonly shiftId: string;
    readonly problem: Problem;
  } | null>(null);
  const busy = useRef(false);
  // One key per shift until the server has answered, so a retry after a lost
  // answer returns the same record. Memory only: nothing is stored on the phone.
  const clockKeys = useRef(new Map<string, string>());

  const refresh = useCallback(async () => {
    const outcome = await loadToday(session, clock ? clock() : new Date());
    if (outcome.ok) {
      setActionProblem(null);
    }
    setLoad(
      outcome.ok
        ? { name: "ready", data: outcome.value }
        : { name: "failed", problem: outcome.problem }
    );
  }, [session, clock]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function onToken(token: string) {
    if (busy.current) {
      return;
    }
    busy.current = true;
    setScanning(true);
    setScanProblem(null);
    setActionProblem(null);
    const outcome = await startVisit(session, token);
    busy.current = false;
    setScanning(false);
    if (outcome.ok) {
      markInstallValue("janitor");
      setPanel("none");
      setNotice(`Visit started at ${outcome.value.areaName}.`);
      await refresh();
      return;
    }
    setScanProblem(outcome.problem);
    if (outcome.problem.kind === "visit-open") {
      await refresh();
    }
  }

  async function onClockIn(shiftId: string) {
    if (busy.current) {
      return;
    }
    // The key first: if it cannot be made, nothing is left marked busy.
    let key = clockKeys.current.get(shiftId);
    if (key === undefined) {
      key = crypto.randomUUID();
      clockKeys.current.set(shiftId, key);
    }
    busy.current = true;
    setClockingId(shiftId);
    setNotice(null);
    setClockProblem(null);
    const outcome = await clockIn(
      session,
      shiftId,
      key,
      clock ? clock() : new Date()
    );
    busy.current = false;
    setClockingId(null);
    if (outcome.ok || outcome.problem.kind === "already-clocked-in") {
      clockKeys.current.delete(shiftId);
      setClockedIn((previous) => new Set(previous).add(shiftId));
      return;
    }
    if (outcome.problem.kind === "clock-in-closed") {
      clockKeys.current.delete(shiftId);
    }
    setClockProblem({ shiftId, problem: outcome.problem });
  }

  async function markDone(visit: CleanerVisit) {
    if (busy.current) {
      return;
    }
    busy.current = true;
    setDoneId(visit.id);
    setNotice(null);
    setActionProblem(null);
    const outcome = await completeVisit(session, visit.id);
    busy.current = false;
    setDoneId(null);
    if (outcome.ok) {
      setNotice(`${visit.areaName} is done.`);
      await refresh();
      return;
    }
    setActionProblem(outcome.problem);
  }

  async function sendReport(report: Parameters<typeof reportProblem>[1]) {
    const outcome = await reportProblem(session, report);
    if (outcome.ok) {
      setPanel("none");
      setNotice("Your report was sent to your supervisor.");
      return null;
    }
    return outcome.problem;
  }

  return (
    <section aria-labelledby="today-title" className="flex flex-col gap-5">
      <h2 className="text-2xl font-semibold tracking-tight" id="today-title">
        Today
      </h2>

      {load.name === "loading" ? (
        <p className="text-pwa-muted text-lg" role="status">
          Loading your shifts…
        </p>
      ) : null}

      {load.name === "failed" ? (
        <section className="flex flex-col gap-3">
          <p
            className="bg-pwa-surface text-pwa-bad rounded-xl p-4 text-lg"
            role="alert"
          >
            {problemMessage(load.problem)}
          </p>
          <button
            className={PRIMARY_BUTTON}
            onClick={() => {
              setLoad({ name: "loading" });
              void refresh();
            }}
            type="button"
          >
            Try again
          </button>
        </section>
      ) : null}

      {notice ? (
        <p className="bg-pwa-surface rounded-xl p-4 text-lg" role="status">
          {notice}
        </p>
      ) : null}

      {load.name === "ready" &&
      load.data.shifts.length === 0 &&
      orphans(load.data).length === 0 ? (
        <section className="bg-pwa-surface flex flex-col gap-2 rounded-xl p-4">
          <p className="text-lg font-semibold" role="status">
            No shift today
          </p>
          <p className="text-pwa-muted text-base">
            If you expected one, ask your supervisor.
          </p>
        </section>
      ) : null}

      {load.name === "ready" && orphans(load.data).length > 0 ? (
        <section
          aria-labelledby="earlier-title"
          className="bg-pwa-surface flex flex-col gap-3 rounded-xl p-4"
        >
          <h3 className="text-lg font-semibold" id="earlier-title">
            Still open from earlier
          </h3>
          <ul className="flex flex-col gap-2">
            {orphans(load.data).map((visit) => (
              <li className="flex flex-col gap-2" key={visit.id}>
                <span className="text-lg">{visit.areaName}</span>
                <button
                  className={PRIMARY_BUTTON}
                  disabled={doneId !== null}
                  onClick={() => void markDone(visit)}
                  type="button"
                >
                  {doneId === visit.id
                    ? "Saving…"
                    : `Mark ${visit.areaName} done`}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {load.name === "ready"
        ? load.data.shifts.map((shift) => (
            <section
              aria-label={`${shift.shiftName}, ${shift.zoneName}`}
              className="bg-pwa-surface flex flex-col gap-3 rounded-xl p-4"
              key={shift.id}
            >
              <div>
                <h3 className="text-lg font-semibold">{shift.shiftName}</h3>
                <p className="text-pwa-muted text-base">
                  {shift.startsAt} to {shift.endsAt} · {shift.zoneName}
                </p>
                {shift.note ? <p className="text-base">{shift.note}</p> : null}
              </div>
              <ClockInRow
                clockedIn={clockedIn.has(shift.id)}
                disabled={clockingId !== null}
                onClockIn={() => void onClockIn(shift.id)}
                open={shiftIsOn(shift, clock ? clock() : new Date())}
                pending={clockingId === shift.id}
                problem={
                  clockProblem?.shiftId === shift.id
                    ? clockProblem.problem
                    : null
                }
                shiftName={shift.shiftName}
              />
              <ul className="flex flex-col gap-2">
                {shift.areas.map((area) => {
                  const visit = visitFor(load.data.visits, shift, area.id);
                  return (
                    <li
                      className="border-pwa-rule flex flex-col gap-2 border-t-2 pt-2"
                      key={area.id}
                    >
                      <span className="text-lg">{area.name}</span>
                      {visit?.completedAt ? (
                        <span className="text-base font-semibold">Done</span>
                      ) : null}
                      {visit && !visit.completedAt ? (
                        <button
                          className={PRIMARY_BUTTON}
                          disabled={doneId !== null}
                          onClick={() => void markDone(visit)}
                          type="button"
                        >
                          {doneId === visit.id
                            ? "Saving…"
                            : `Mark ${area.name} done`}
                        </button>
                      ) : null}
                      {visit ? null : (
                        <span className="text-pwa-muted text-base">
                          Not visited yet
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        : null}

      {actionProblem ? (
        <p className="text-pwa-bad text-lg" role="alert">
          {problemMessage(actionProblem)}
        </p>
      ) : null}

      {panel === "scan" ? (
        <ScanPanel
          busy={scanning}
          onClose={() => setPanel("none")}
          onToken={(token) => void onToken(token)}
          problem={scanProblem}
        />
      ) : null}

      {panel === "problem" && load.name === "ready" ? (
        <ProblemForm
          areas={reportableAreas(load.data)}
          onCancel={() => setPanel("none")}
          onSend={sendReport}
        />
      ) : null}

      {panel === "reports" ? (
        <MyReports onClose={() => setPanel("none")} session={session} />
      ) : null}

      {panel === "none" && load.name === "ready" ? (
        <div className="flex flex-col gap-3">
          <button
            className={PRIMARY_BUTTON}
            onClick={() => {
              setNotice(null);
              setScanProblem(null);
              setPanel("scan");
            }}
            type="button"
          >
            Scan an area label
          </button>
          {reportableAreas(load.data).length > 0 ? (
            <button
              className={SECONDARY_BUTTON}
              onClick={() => {
                setNotice(null);
                setPanel("problem");
              }}
              type="button"
            >
              Report a problem
            </button>
          ) : (
            <p className="text-pwa-muted text-base">
              You can report a problem when you have a shift with areas.
            </p>
          )}
          <button
            className={SECONDARY_BUTTON}
            onClick={() => {
              setNotice(null);
              setPanel("reports");
            }}
            type="button"
          >
            My reports
          </button>
        </div>
      ) : null}

      <InstallHint
        afterVisits={3}
        appId="janitor"
        benefit="Open Janitor from your home screen at the start of every shift."
        title="Install Janitor"
      />
    </section>
  );
}
