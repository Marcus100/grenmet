import { llmsTxtResponse } from "@barrelsgd/ui/lib/llms-txt";
import { env } from "@/env";
import { buildLlmsText } from "@/lib/llms-txt";
import { getAllPublicBusinesses } from "@/lib/public-businesses";

// Built from this environment's site address and the live listing at request time.
export const dynamic = "force-dynamic";

/** The deploy sets NEXT_PUBLIC_SITE_URL; this is the production address if it is unset. */
const FALLBACK_SITE_URL = "https://bookings.barrels.gd";

export async function GET(): Promise<Response> {
  const { businesses, complete } =
    await getAllPublicBusinesses("bookings-llms-txt");
  return llmsTxtResponse(
    buildLlmsText(env.NEXT_PUBLIC_SITE_URL ?? FALLBACK_SITE_URL, businesses),
    complete
  );
}
