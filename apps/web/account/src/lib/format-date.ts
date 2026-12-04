/**
 * A calendar date in long English form, for example "1 December 2026".
 * Pass `timeZone` (such as "America/Grenada") to read the day in that zone.
 */
export function formatDate(value: string, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeZone,
  }).format(new Date(value));
}
