import { llmsTxtResponse } from "@barrelsgd/ui/lib/llms-txt";
// biome-ignore lint/correctness/noUndeclaredDependencies: content-collections is the generated content alias, which sitemap.ts imports under the biome.jsonc override; this file is not on that list (changing biome.jsonc needs the owner).
import { allHurricanepages } from "content-collections";
import { env } from "@/lib/env";
import { buildLlmsText } from "@/lib/llms-txt";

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
