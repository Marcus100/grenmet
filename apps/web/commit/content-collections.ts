import { defineCollection, defineConfig } from "@content-collections/core";
import { compileMDX } from "@content-collections/mdx";
import remarkGfm from "remark-gfm";
import { rehypeHeadingLinks } from "./src/lib/heading-links";
import { postFrontMatter } from "./src/lib/post-schema";
import { remarkPullLinks } from "./src/lib/pull-links";
import { remarkUnwrapEntries } from "./src/lib/unwrap-entries";

// One MDX file per post in content/posts. The file name is the anchor on the
// page (`/#v1-0-0`), so never rename a published file.
const posts = defineCollection({
  name: "posts",
  directory: "content/posts",
  include: "*.mdx",
  schema: postFrontMatter,
  transform: async (doc, context) => {
    const body = await compileMDX(context, doc, {
      remarkPlugins: [remarkGfm, remarkUnwrapEntries, remarkPullLinks],
      rehypePlugins: [[rehypeHeadingLinks, { prefix: doc._meta.path }]],
    });
    return { ...doc, body, slug: doc._meta.path };
  },
});

export default defineConfig({
  collections: [posts],
});
