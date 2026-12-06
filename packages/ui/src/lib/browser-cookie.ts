/**
 * The one place browser code assigns `document.cookie`. The Cookie Store API
 * is missing from browsers we still serve, so the string form stays.
 */
export function writeBrowserCookie(serialized: string): void {
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is not in every supported browser.
  document.cookie = serialized;
}
