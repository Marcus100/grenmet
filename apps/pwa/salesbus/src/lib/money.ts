// Money and dates for the van screens. Amounts are whole minor units (cents) from
// the first keystroke to the API, so no floating-point price ever leaves the app.

const MONEY_PATTERN = /^\d{1,9}(?:\.\d{1,2})?$/u;
const CENTS_PER_UNIT = 100;
const GRENADA_ZONE = "America/Grenada";

/** "XCD 12.50" for 1250 minor units. */
export function formatMoney(minor: number): string {
  return `XCD ${(minor / CENTS_PER_UNIT).toFixed(2)}`;
}

/** What a price field shows for a stored amount: "12.50", or "" for none. */
export function moneyText(minor: number | null): string {
  return minor === null ? "" : (minor / CENTS_PER_UNIT).toFixed(2);
}

/**
 * Reads what a person typed ("12", "12.5", "12.50") as minor units. Empty or
 * anything else (a minus sign, letters, three decimals) is null.
 */
export function parseMoney(text: string): number | null {
  const trimmed = text.trim();
  if (!MONEY_PATTERN.test(trimmed)) {
    return null;
  }
  const [whole = "0", fraction = ""] = trimmed.split(".");
  return Number(whole) * CENTS_PER_UNIT + Number(fraction.padEnd(2, "0"));
}

/** Today's date in Grenada as YYYY-MM-DD, the date a run belongs to. */
export function grenadaToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: GRENADA_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const pick = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}
