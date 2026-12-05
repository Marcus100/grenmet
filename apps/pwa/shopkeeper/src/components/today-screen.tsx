"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatSoldAt, ReceiptView } from "@/components/receipt-view";
import { ALERT, BUTTON, BUTTON_QUIET, NOTICE } from "@/components/ui";
import { formatMoney } from "@/lib/money";
import { type Problem, problemMessage } from "@/lib/problems";
import {
  type DaySales,
  loadDay,
  type Receipt,
  voidSale,
} from "@/lib/sales-api";
import type { ShopSession } from "@/lib/session";

interface TodayScreenProps {
  readonly businessId: string;
  readonly businessName: string;
  readonly session: ShopSession;
}

/** Today's sales and total. Tap a row for its receipt; void it there. */
export function TodayScreen({
  businessId,
  businessName,
  session,
}: TodayScreenProps) {
  const [day, setDay] = useState<DaySales | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Receipt | null>(null);
  const [more, setMore] = useState(false);
  const [pages, setPages] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    setProblem(null);
    const outcome = await loadDay(session, businessId, 1);
    setLoading(false);
    if (outcome.ok) {
      setPages(1);
      setDay(outcome.value);
    } else {
      setProblem(outcome.problem);
    }
  }, [session, businessId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function loadMore() {
    if (!day) {
      return;
    }
    setMore(true);
    const nextPage = pages + 1;
    const outcome = await loadDay(session, businessId, nextPage);
    setMore(false);
    if (outcome.ok) {
      // New sales shift the pages, so a row may come twice: keep each sale once.
      const seen = new Set(day.sales.map((sale) => sale.id));
      const fresh = outcome.value.sales.filter((sale) => !seen.has(sale.id));
      setPages(nextPage);
      setDay({ ...outcome.value, sales: [...day.sales, ...fresh] });
    } else {
      setProblem(outcome.problem);
    }
  }

  if (selected) {
    return (
      <SaleDetail
        businessId={businessId}
        businessName={businessName}
        onBack={() => setSelected(null)}
        onVoided={() => {
          setSelected(null);
          void load();
        }}
        receipt={selected}
        session={session}
      />
    );
  }

  return (
    <section aria-labelledby="today-title" className="flex flex-col gap-4">
      <h2 className="text-2xl font-semibold tracking-tight" id="today-title">
        Today
      </h2>
      {problem ? (
        <div className="flex flex-col gap-3">
          <p className={ALERT} role="alert">
            {problemMessage(problem)}
          </p>
          <button className={BUTTON} onClick={() => void load()} type="button">
            Try again
          </button>
        </div>
      ) : null}
      {loading && day === null && !problem ? (
        <p className="text-pwa-muted text-base" role="status">
          Loading today's sales…
        </p>
      ) : null}
      {day ? (
        <>
          <div className="bg-pwa-surface flex flex-col gap-1 rounded-lg p-4">
            <p className="text-pwa-muted text-sm">Takings today</p>
            <p className="text-3xl font-semibold">
              {formatMoney(day.totalMinor)}
            </p>
            <p className="text-pwa-muted text-sm">
              {day.saleCount} {day.saleCount === 1 ? "sale" : "sales"}
              {day.voidCount > 0 ? `, ${day.voidCount} voided` : ""}
            </p>
          </div>
          {day.sales.length === 0 ? (
            <p className={NOTICE} role="status">
              No sales yet today.
            </p>
          ) : (
            <ul className="divide-pwa-rule flex flex-col divide-y">
              {day.sales.map((sale) => (
                <li key={sale.id}>
                  <button
                    className="flex min-h-14 w-full items-center justify-between gap-3 py-2 text-left"
                    onClick={() => setSelected(sale)}
                    type="button"
                  >
                    <span className="flex flex-col">
                      <span className="font-semibold">
                        Receipt {sale.receipt_number}
                        {sale.kind === "void" ? " (void)" : ""}
                        {sale.voided_by_sale_id ? " (voided)" : ""}
                      </span>
                      <span className="text-pwa-muted text-sm">
                        {formatSoldAt(sale.sold_at)}
                      </span>
                    </span>
                    <span className="shrink-0 font-semibold">
                      {formatMoney(sale.total_minor, sale.currency)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {day.sales.length < day.count ? (
            <button
              className={BUTTON_QUIET}
              disabled={more}
              onClick={() => void loadMore()}
              type="button"
            >
              {more ? "Loading…" : "Show more"}
            </button>
          ) : null}
          <button
            className={BUTTON_QUIET}
            disabled={loading}
            onClick={() => void load()}
            type="button"
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </>
      ) : null}
    </section>
  );
}

interface SaleDetailProps {
  readonly businessId: string;
  readonly businessName: string;
  readonly onBack: () => void;
  readonly onVoided: () => void;
  readonly receipt: Receipt;
  readonly session: ShopSession;
}

/** A receipt from today, with a confirmed void. The void keeps one id until it works. */
function SaleDetail({
  businessId,
  businessName,
  onBack,
  onVoided,
  receipt,
  session,
}: SaleDetailProps) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const voidId = useRef<string | null>(null);
  const sending = useRef(false);
  const voidable =
    receipt.kind === "sale" && receipt.voided_by_sale_id === null;

  async function confirmVoid() {
    if (sending.current) {
      return;
    }
    sending.current = true;
    setBusy(true);
    setProblem(null);
    voidId.current ??= crypto.randomUUID();
    const outcome = await voidSale(session, businessId, {
      saleId: receipt.id,
      voidId: voidId.current,
    });
    sending.current = false;
    setBusy(false);
    if (outcome.ok) {
      onVoided();
      return;
    }
    setProblem(outcome.problem);
  }

  return (
    <div className="flex flex-col gap-4">
      <button
        className="text-pwa-accent min-h-11 self-start font-semibold"
        onClick={onBack}
        type="button"
      >
        Back to today
      </button>
      <ReceiptView businessName={businessName} receipt={receipt} />
      {problem ? (
        <p className={ALERT} role="alert">
          {problemMessage(problem)}
        </p>
      ) : null}
      {voidable && !confirming ? (
        <button
          className={BUTTON_QUIET}
          onClick={() => setConfirming(true)}
          type="button"
        >
          Void this sale
        </button>
      ) : null}
      {voidable && confirming ? (
        <fieldset aria-label="Confirm void" className="flex flex-col gap-3">
          <p className={NOTICE}>
            Void receipt {receipt.receipt_number} for{" "}
            {formatMoney(receipt.total_minor, receipt.currency)}? This takes it
            off today's total and cannot be undone.
          </p>
          <button
            className={BUTTON}
            disabled={busy}
            onClick={() => void confirmVoid()}
            type="button"
          >
            {busy ? "Voiding…" : "Yes, void the sale"}
          </button>
          <button
            className={BUTTON_QUIET}
            disabled={busy}
            onClick={() => setConfirming(false)}
            type="button"
          >
            Keep the sale
          </button>
        </fieldset>
      ) : null}
    </div>
  );
}
