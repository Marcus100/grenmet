// Front matter of a post. Everything after `draft` is optional, so posts
// written before structured entries stay valid.
// Imported by `content-collections.ts`, so keep it free of `@/` aliases.

import { z } from "zod";
import { APPS } from "./apps";

export const postFrontMatter = z.object({
  content: z.string(),
  title: z.string(),
  summary: z.string(),
  // ISO date, e.g. "2026-10-27".
  date: z.iso.date(),
  // Release this post describes, e.g. "1.0.0" (tag v1.0.0). Omit for
  // posts that are not tied to a release.
  release: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/u)
    .optional(),
  draft: z.boolean().default(false),
  // Apps the release touches, from the fixed list in `apps.ts`.
  apps: z.array(z.enum(APPS)).optional(),
  // Three to six one-line highlights shown at the top of the release page.
  highlights: z.array(z.string().min(1)).min(3).max(6).optional(),
  // True when readers must act (see the "Breaking changes and notices" section).
  breaking: z.boolean().default(false),
});
