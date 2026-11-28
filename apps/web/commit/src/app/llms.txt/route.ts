import { llmsTxtResponse } from "@barrelsgd/ui/lib/llms-txt";
import { env } from "@/env";
import { getPosts } from "@/lib/content";
import { buildLlmsText } from "@/lib/llms-txt";

// Posts are compiled at build time, so the file is static, like the feed.
export const dynamic = "force-static";

export function GET(): Response {
  return llmsTxtResponse(buildLlmsText(env.COMMIT_SITE_URL, getPosts()));
}
