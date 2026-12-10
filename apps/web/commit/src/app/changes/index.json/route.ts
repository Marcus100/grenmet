import { buildChangeIndex } from "@/lib/changes";
import { getPosts } from "@/lib/content";

// The change index as JSON, written at build time (static export).
export const dynamic = "force-static";

export function GET(): Response {
  return Response.json(buildChangeIndex(getPosts()));
}
