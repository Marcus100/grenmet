/** One query-string value as trimmed text, or null when absent or blank. */
export function readQueryParam(
  value: string | string[] | undefined
): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first ? first.trim() : null;
}
