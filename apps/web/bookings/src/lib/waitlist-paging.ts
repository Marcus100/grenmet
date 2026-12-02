// The waitlist list's paging (#2054). Plain constants, so the Studio page can
// name the cap without importing the server-only API module.

/** The API's largest page for the waitlist list (its limit is 500). */
export const WAITLIST_PAGE_SIZE = 500;
/** A safety cap on the pages read: at most this many entries for one day. */
export const WAITLIST_MAX_PAGES = 20;
export const WAITLIST_MAX_ENTRIES = WAITLIST_PAGE_SIZE * WAITLIST_MAX_PAGES;
