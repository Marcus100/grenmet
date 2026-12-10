"use client";

import {
  useAuthGetAppIdentity,
  useAviationmetListWarnings,
  useOrganisationsListMine,
  type WarningPublic,
} from "@barrelsgd/api-client";
import { Button } from "@barrelsgd/ui/components/ui/button";
import { useEffect, useState } from "react";
import {
  countdown,
  errorStatus,
  formatDesk,
  isInForce,
  statusLabel,
} from "@/lib/aviationmet/warnings";
import { WarningPanel } from "./warning-detail";
import { WarningForm } from "./warning-form";

const TICK_MS = 30_000;
const PAGE_SIZE = 50;

function Row({
  now,
  onOpen,
  warning,
}: {
  now: Date;
  onOpen: () => void;
  warning: WarningPublic;
}) {
  return (
    <li className="border-b py-2 last:border-b-0">
      <button
        className="w-full text-left text-sm"
        onClick={onOpen}
        type="button"
      >
        <span className="font-medium">
          {warning.aerodrome} {warning.phenomenon.replaceAll("_", " ")}
        </span>{" "}
        <span>{statusLabel(warning, now)}</span>
        {isInForce(warning, now) ? (
          <span className="text-muted-foreground">
            {" "}
            · {countdown(warning.valid_to, now)}
          </span>
        ) : null}
        <span className="text-muted-foreground block text-xs">
          {formatDesk(warning.valid_from)} to {formatDesk(warning.valid_to)}
        </span>
        <span className="block font-mono text-xs">{warning.text}</span>
      </button>
    </li>
  );
}

export function WarningsDesk() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const [chosenOrg, setChosenOrg] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);

  const mine = useOrganisationsListMine({ query: { retry: false } });
  const identity = useAuthGetAppIdentity(
    { path: { app: "gaa-admin" } },
    { query: { retry: false } }
  );
  const me = identity.data?.id ?? null;
  const memberships = (mine.data ?? []).filter((m) => m.status === "active");
  const organisationId = chosenOrg ?? memberships[0]?.organisation.id ?? null;

  const list = useAviationmetListWarnings(
    {
      headers: { "X-Barrels-Organisation": organisationId ?? "" },
      query: { size: PAGE_SIZE },
    },
    { query: { enabled: organisationId !== null, retry: false } }
  );

  if (mine.isPending) return <p role="status">Loading…</p>;
  if (mine.isError || organisationId === null) {
    return (
      <p role="alert">
        {mine.isError
          ? "Your organisations could not be loaded."
          : "You are not a member of an organisation with aviation warnings."}
      </p>
    );
  }
  if (list.isPending) return <p role="status">Loading warnings…</p>;
  if (list.isError) {
    const denied = errorStatus(list.error) === 403;
    return (
      <div role="alert">
        <h1 className="text-lg font-semibold">Aviation warnings</h1>
        <p>
          {denied
            ? "Aviation warnings access needed. Ask a GMS administrator for an aviation met role."
            : "The warnings could not be loaded."}
        </p>
        {denied ? null : (
          <Button
            onClick={() => list.refetch()}
            type="button"
            variant="outline"
          >
            Try again
          </Button>
        )}
      </div>
    );
  }

  const warnings = list.data.data;
  const inForce = warnings.filter((w) => isInForce(w, now));
  const recent = warnings.filter((w) => !isInForce(w, now));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">Aviation warnings</h1>
        <div className="flex items-center gap-2">
          {memberships.length > 1 ? (
            <select
              aria-label="Organisation"
              className="border-input bg-background h-9 rounded-md border px-2 text-sm"
              onChange={(e) => {
                setChosenOrg(e.target.value);
                setSelected(null);
              }}
              value={organisationId}
            >
              {memberships.map((m) => (
                <option key={m.organisation.id} value={m.organisation.id}>
                  {m.organisation.name}
                </option>
              ))}
            </select>
          ) : null}
          <Button
            onClick={() => {
              setDrafting(true);
              setSelected(null);
            }}
            type="button"
          >
            Draft a warning
          </Button>
        </div>
      </div>

      {drafting ? (
        <WarningForm
          now={() => new Date()}
          onCancel={() => setDrafting(false)}
          onCreated={(id) => {
            setDrafting(false);
            setSelected(id);
            list.refetch();
          }}
          organisationId={organisationId}
        />
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <section aria-label="In force">
            <h2 className="text-sm font-medium">In force</h2>
            {inForce.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                No warnings in force
              </p>
            ) : (
              <ul>
                {inForce.map((w) => (
                  <Row
                    key={w.id}
                    now={now}
                    onOpen={() => {
                      setSelected(w.id);
                      setDrafting(false);
                    }}
                    warning={w}
                  />
                ))}
              </ul>
            )}
          </section>
          <section aria-label="Recent">
            <h2 className="text-sm font-medium">Recent</h2>
            {recent.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                No recent warnings
              </p>
            ) : (
              <ul>
                {recent.map((w) => (
                  <Row
                    key={w.id}
                    now={now}
                    onOpen={() => {
                      setSelected(w.id);
                      setDrafting(false);
                    }}
                    warning={w}
                  />
                ))}
              </ul>
            )}
          </section>
        </div>
        {selected ? (
          <WarningPanel
            key={selected}
            me={me}
            now={now}
            onChanged={() => list.refetch()}
            organisationId={organisationId}
            warningId={selected}
          />
        ) : null}
      </div>
    </div>
  );
}
