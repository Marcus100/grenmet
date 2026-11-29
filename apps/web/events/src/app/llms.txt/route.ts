import { llmsTxtResponse } from "@barrelsgd/ui/lib/llms-txt";
import { listEvents, listGroups } from "@/data/events-api";
import { env } from "@/env";
import { buildLlmsText } from "@/lib/llms-txt";
import { reportError } from "@/lib/report-error";

export const dynamic = "force-dynamic";

/** Upcoming events and groups when the API answers; a failure is reported and said in the file. */
export async function GET(): Promise<Response> {
  const [events, groups] = await Promise.all([
    listEvents({}).catch((error: unknown) => {
      reportError(error, "events-llms-txt");
      return null;
    }),
    listGroups().catch((error: unknown) => {
      reportError(error, "events-llms-txt");
      return null;
    }),
  ]);
  return llmsTxtResponse(
    buildLlmsText(env.NEXT_PUBLIC_SITE_URL, { events, groups }),
    events !== null && groups !== null
  );
}
