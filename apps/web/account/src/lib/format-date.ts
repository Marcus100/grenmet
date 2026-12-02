/** A calendar date in long English form, for example "1 December 2026". */
export function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "long" }).format(
    new Date(value)
  );
}
