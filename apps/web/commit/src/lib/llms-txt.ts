// llms.txt (llmstxt.org) for Commit: every published post, linked the same way
// to the RSS feed (its own page under /releases).

import { llmsText } from "@barrelsgd/ui/lib/llms-txt";
import { releasePath } from "@/lib/releases";

const TRAILING_SLASHES = /\/+$/u;

export interface LlmsPost {
  readonly date: string;
  readonly release?: string | null;
  readonly slug: string;
  readonly summary: string;
  readonly title: string;
}

export function buildLlmsText(
  siteUrl: string,
  posts: readonly LlmsPost[]
): string {
  const base = siteUrl.replace(TRAILING_SLASHES, "");
  return llmsText({
    name: "Commit",
    summary: "How Barrels Grenada builds its platform, release by release.",
    details:
      "Commit is the engineering blog of Barrels Grenada (https://barrels.gd/): release notes for every release and a weekly post on how the software is built. The RSS feed is at /feed.xml.",
    sections: [
      {
        heading: "Posts",
        links: posts.map((post) => ({
          title: post.release ? `${post.release}: ${post.title}` : post.title,
          url: `${base}${releasePath(post.slug)}`,
          description: [post.date, post.summary].filter(Boolean).join(". "),
        })),
        empty: "No posts are published yet.",
      },
      {
        heading: "Optional",
        links: [{ title: "RSS feed", url: `${base}/feed.xml` }],
      },
    ],
  });
}
