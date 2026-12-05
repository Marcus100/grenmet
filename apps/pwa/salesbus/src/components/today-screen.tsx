"use client";

import type {
  SalesbusRoutePublic as Route,
  SalesbusRunPublic as Run,
  SalesbusVisitPublic as Visit,
} from "@barrelsgd/api-client";
import { Empty, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/notice";

type StopStatus = "waiting" | "done" | "skipped";

const STATUS_WORDS: Record<StopStatus, string> = {
  waiting: "Waiting",
  done: "Done",
  skipped: "Skipped",
};

/** Each stop's status from the visits recorded so far. */
export function stopStatus(
  stopId: string,
  visits: readonly Visit[]
): StopStatus {
  const visit = visits.find((row) => row.stop_id === stopId);
  if (!visit) {
    return "waiting";
  }
  return visit.outcome === "visited" ? "done" : "skipped";
}

interface TodayProps {
  readonly busy: boolean;
  readonly onBack: () => void;
  readonly onEndOfDay: () => void;
  readonly onOpenRun: (run: Run) => void;
  readonly onOpenStop: (stopId: string) => void;
  readonly onStart: (route: Route) => void;
  readonly routes: Route[];
  readonly run: Run | null;
  readonly runs: Run[];
  readonly visits: Visit[];
}

/** Today: the run's stops in order, or the routes to start a run from. */
export function TodayScreen(props: TodayProps) {
  const { run } = props;
  if (run === null) {
    return <RoutePicker {...props} />;
  }
  const done = run.stops.filter(
    (stop) => stopStatus(stop.id, props.visits) !== "waiting"
  ).length;
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-2xl font-semibold tracking-tight">
          {run.route_name}
        </h2>
        <p className="text-pwa-muted text-lg">
          {done} of {run.stops.length} stops done
        </p>
        {props.runs.length > 1 ? (
          <button
            className="text-pwa-accent min-h-11 self-start font-semibold"
            onClick={props.onBack}
            type="button"
          >
            Other routes
          </button>
        ) : null}
      </div>
      <ol className="flex flex-col gap-3">
        {run.stops.map((stop) => {
          const status = stopStatus(stop.id, props.visits);
          return (
            <li key={stop.id}>
              <button
                className="border-pwa-rule flex min-h-16 w-full items-center justify-between gap-3 rounded-xl border-2 px-4 text-left disabled:opacity-70"
                disabled={status !== "waiting"}
                onClick={() => props.onOpenStop(stop.id)}
                type="button"
              >
                <span className="min-w-0 text-lg font-semibold break-words">
                  {stop.position}. {stop.label}
                </span>
                <span
                  className={
                    status === "waiting"
                      ? "text-pwa-accent shrink-0 text-base font-semibold"
                      : "text-pwa-muted shrink-0 text-base font-semibold"
                  }
                >
                  {STATUS_WORDS[status]}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <button
        className={PRIMARY_BUTTON}
        onClick={props.onEndOfDay}
        type="button"
      >
        See the day's totals
      </button>
    </section>
  );
}

function RoutePicker({ busy, onOpenRun, onStart, routes, runs }: TodayProps) {
  if (routes.length === 0) {
    return (
      <Empty>No routes yet. Open the Routes tab on a laptop to add one.</Empty>
    );
  }
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-2xl font-semibold tracking-tight">Today</h2>
      <ul className="flex flex-col gap-3">
        {routes.map((route) => {
          const existing = runs.find((row) => row.route_id === route.id);
          return (
            <li
              className="border-pwa-rule flex flex-col gap-3 rounded-xl border-2 p-4"
              key={route.id}
            >
              <p className="text-lg font-semibold break-words">{route.name}</p>
              <p className="text-pwa-muted text-base">
                {route.stops.length} stops
              </p>
              {existing ? (
                <button
                  className={SECONDARY_BUTTON}
                  onClick={() => onOpenRun(existing)}
                  type="button"
                >
                  Open today's run
                </button>
              ) : (
                <button
                  className={PRIMARY_BUTTON}
                  disabled={busy}
                  onClick={() => onStart(route)}
                  type="button"
                >
                  Start today's run
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
