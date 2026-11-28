import { env } from "@/env";
import { buildLlmsText } from "@/lib/llms-txt";
import { getAllPublicBusinesses } from "@/lib/public-businesses";

// Built from this environment's site address and the live listing at request time.
export const dynamic = "force-dynamic";

/** The deploy sets NEXT_PUBLIC_SITE_URL; this is the production address if it is unset. */
const FALLBACK_SITE_URL = "https://bookings.barrels.gd";

export async function GET(): Promise<Response> {
  const businesses = await getAllPublicBusinesses("bookings-llms-txt");
  return new Response(
    buildLlmsText(env.NEXT_PUBLIC_SITE_URL ?? FALLBACK_SITE_URL, businesses),
    {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        // A file that could not read the list is never kept by a cache.
        "Cache-Control":
          businesses === null ? "no-store" : "public, max-age=3600",
      },
    }
  );
}
