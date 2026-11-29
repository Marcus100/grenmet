import { llmsTxtResponse } from "@barrelsgd/ui/lib/llms-txt";
import { getAllPages } from "@/lib/content";
import { env } from "@/lib/env";
import { buildLlmsText } from "@/lib/llms-txt";

/** Built from this environment's site address, like the sitemap. */
export const dynamic = "force-dynamic";

export function GET(): Response {
  return llmsTxtResponse(
    buildLlmsText(getAllPages(), env.NEXT_PUBLIC_SITE_URL)
  );
}
