import { llmsTxtResponse } from "@barrelsgd/ui/lib/llms-txt";
import { buildLlmsText } from "@/lib/llms-txt";

// The site is a static export: the file is written at build time.
export const dynamic = "force-static";

export function GET(): Response {
  return llmsTxtResponse(buildLlmsText());
}
