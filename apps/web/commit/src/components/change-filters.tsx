"use client";

import { type ChangeEvent, useEffect, useState } from "react";
import { ChangeList } from "@/components/change-list";
import { APP_LABELS, type AppSlug } from "@/lib/apps";
import {
  CHANGE_TYPE_LABELS,
  CHANGE_TYPES,
  type ChangeEntry,
  type ChangeFilters,
  filterEntries,
  GENERAL_APP,
  hasFilters,
  NO_FILTERS,
  parseFilters,
  serializeFilters,
} from "@/lib/changes";

// The one client component of the changes page (#3184). The server renders
// every entry with no controls, so the page works without JavaScript; after
// hydration the controls appear and filter the same list in the browser. The
// filters live in the URL query (?app=&type=&q=).

const controlClass =
  "mt-1 block min-h-11 w-full rounded-md bg-white px-3 text-sm/6 text-gray-900 ring-1 ring-gray-950/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:bg-gray-950 dark:text-white dark:ring-white/20";
const labelClass =
  "block text-sm/6 font-medium text-gray-700 dark:text-gray-300";

export function ChangeFilterList({
  apps,
  entries,
}: {
  /** Apps with at least one entry, for the app menu. */
  apps: readonly AppSlug[];
  entries: readonly ChangeEntry[];
}) {
  const [ready, setReady] = useState(false);
  const [filters, setFilters] = useState<ChangeFilters>(NO_FILTERS);

  useEffect(() => {
    const read = () => setFilters(parseFilters(window.location.search));
    read();
    setReady(true);
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);

  const update = (next: ChangeFilters) => {
    setFilters(next);
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${serializeFilters(next)}`
    );
  };

  const shown = filterEntries(entries, filters);
  const active = hasFilters(filters);

  return (
    <div>
      {ready ? (
        <search>
          <form
            aria-label="Filter changes"
            className="grid gap-4 sm:grid-cols-2"
            onSubmit={(event) => event.preventDefault()}
          >
            <div>
              <label className={labelClass} htmlFor="change-app">
                App
              </label>
              <select
                className={controlClass}
                id="change-app"
                onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                  update({ ...filters, app: event.target.value })
                }
                value={filters.app}
              >
                <option value="">All apps</option>
                {apps.map((app) => (
                  <option key={app} value={app}>
                    {APP_LABELS[app]}
                  </option>
                ))}
                <option value={GENERAL_APP}>Platform and general</option>
              </select>
            </div>
            <div>
              <label className={labelClass} htmlFor="change-type">
                Type of change
              </label>
              <select
                className={controlClass}
                id="change-type"
                onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                  update({
                    ...filters,
                    type: event.target.value as ChangeFilters["type"],
                  })
                }
                value={filters.type}
              >
                <option value="">All types</option>
                {CHANGE_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {CHANGE_TYPE_LABELS[type]}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass} htmlFor="change-search">
                Search
              </label>
              <input
                autoComplete="off"
                className={controlClass}
                id="change-search"
                maxLength={200}
                onChange={(event: ChangeEvent<HTMLInputElement>) =>
                  update({ ...filters, q: event.target.value })
                }
                type="search"
                value={filters.q}
              />
            </div>
            <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
              <p
                aria-atomic="true"
                className="text-sm/6 text-gray-600 dark:text-gray-400"
                role="status"
              >
                {shown.length === 1
                  ? "1 change shown"
                  : `${shown.length} changes shown`}
              </p>
              {active ? (
                <button
                  className="inline-flex min-h-11 items-center text-sm/6 font-semibold text-sky-700 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:text-sky-300"
                  onClick={() => update(NO_FILTERS)}
                  type="button"
                >
                  Clear filters
                </button>
              ) : null}
            </div>
          </form>
        </search>
      ) : null}
      {shown.length === 0 ? (
        <p className="mt-8 text-sm/6 text-gray-600 dark:text-gray-400">
          No changes match these filters.
        </p>
      ) : (
        <ChangeList entries={shown} />
      )}
    </div>
  );
}
