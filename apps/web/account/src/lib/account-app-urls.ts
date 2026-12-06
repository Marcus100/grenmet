import type { LauncherUrls } from "@barrelsgd/ui/lib/app-launcher";
import { env } from "@/env";

/**
 * The address of each app this host knows from its own environment, keyed by
 * catalogue id, so a link from staging stays on staging. The header launcher
 * and the Apps page both read it.
 */
export function accountAppUrls(): LauncherUrls {
  return {
    account: "/",
    "barrels-admin": env.ADMIN_APP_URL,
    bookings: env.BOOKINGS_APP_URL,
    events: env.EVENTS_APP_URL,
  };
}
