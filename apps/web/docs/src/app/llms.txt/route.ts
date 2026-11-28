import { llmsTxtResponse } from "@barrelsgd/ui/lib/llms-txt";
import { env } from "@/lib/env";
import { buildLlmsText } from "@/lib/llms-txt";
// The generated content module by its path (the `content-collections` alias
// in tsconfig.json), as src/content-pages.test.ts imports it.
import { allHurricanepages } from "../../../.content-collections/generated";

/** Built from this environment's site address, like the sitemap. */
export const dynamic = "force-dynamic";

export function GET(): Response {
  return llmsTxtResponse(
    buildLlmsText(
      env.NEXT_PUBLIC_SITE_URL,
      allHurricanepages.map((page) => ({
        path: page._meta.path,
        title: page.title,
        description: page.description,
      }))
    )
  );
}
