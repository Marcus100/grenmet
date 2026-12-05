// Money in words for people. Amounts are whole minor units (cents) everywhere in
// the app; major units appear only on screen and in what a person types.

/** The server's ceiling for one amount (10 million XCD). */
export const MAX_AMOUNT_MINOR = 1_000_000_000;

/** "XCD 12.50". A negative amount (a void) reads "-XCD 12.50". */
export function formatMoney(amountMinor: number, currency = "XCD"): string {
  const sign = amountMinor < 0 ? "-" : "";
  const absolute = Math.abs(amountMinor);
  const major = Math.floor(absolute / 100);
  const minor = String(absolute % 100).padStart(2, "0");
  return `${sign}${currency} ${major}.${minor}`;
}

/** A price in words: "No price yet" when the product has none. */
export function formatPrice(
  amountMinor: number | null,
  currency: string | null
): string {
  if (amountMinor === null || currency === null) {
    return "No price yet";
  }
  return formatMoney(amountMinor, currency);
}

const AMOUNT_PATTERN = /^\d{1,9}(?:\.\d{1,2})?$/u;

/**
 * What a person typed ("12", "12.5", "12.50", "12,50") as minor units, or null
 * when it is not a plain amount. Zero is valid; negatives and signs are not.
 */
export function parseAmountMinor(text: string): number | null {
  const cleaned = text.trim().replace(",", ".");
  if (!AMOUNT_PATTERN.test(cleaned)) {
    return null;
  }
  const [major, fraction = ""] = cleaned.split(".");
  const minor = Number(major) * 100 + Number(fraction.padEnd(2, "0"));
  return minor <= MAX_AMOUNT_MINOR ? minor : null;
}

const NOTE_STEPS_MINOR = [500, 1000, 2000, 5000, 10_000];
const MAX_QUICK_AMOUNTS = 4;

/**
 * Quick "cash given" buttons for a total: the exact amount, then the next whole
 * notes above it (5, 10, 20, 50, 100 XCD). Never below the total, no repeats.
 */
export function quickTenders(totalMinor: number): number[] {
  const amounts = [totalMinor];
  for (const step of NOTE_STEPS_MINOR) {
    const rounded = Math.ceil(totalMinor / step) * step;
    if (!amounts.includes(rounded)) {
      amounts.push(rounded);
    }
  }
  return amounts
    .filter((amount) => amount <= MAX_AMOUNT_MINOR)
    .slice(0, MAX_QUICK_AMOUNTS);
}
