import { defineCollection, defineConfig } from "@content-collections/core";
import type { Options as MdxOptions } from "@content-collections/mdx";
import { compileMDX } from "@content-collections/mdx";
import { mdxAnnotations } from "mdx-annotations";
import remarkGfm from "remark-gfm";
import { z } from "zod";

// The staff documentation (#2908) is compiled to a code string at build time.
// No MDX compiler ships in the app; the page only evaluates the compiled
// function body, as apps/web/docs does.

interface HastNode {
  children?: HastNode[];
  properties?: Record<string, unknown>;
  tagName?: string;
  type: string;
  value?: string;
}

// @content-collections/mdx v0.2 Options does not expose recmaPlugins: extend it locally.
interface ExtendedMdxOptions extends MdxOptions {
  recmaPlugins?: NonNullable<MdxOptions["remarkPlugins"]>;
}

const NON_WORD = /[^a-z0-9]+/gu;
const EDGE_DASH = /^-+|-+$/gu;

function textOf(node: HastNode): string {
  if (node.type === "text") {
    return node.value ?? "";
  }
  return (node.children ?? []).map(textOf).join("");
}

function slugify(text: string): string {
  return text.toLowerCase().replace(NON_WORD, "-").replace(EDGE_DASH, "");
}

/** Gives every h2 an id so a section can be linked, with -2, -3 for repeats. */
function rehypeH2Ids() {
  return (tree: HastNode) => {
    const seen = new Map<string, number>();
    const walk = (node: HastNode) => {
      if (node.type === "element" && node.tagName === "h2") {
        const base = slugify(textOf(node));
        const count = (seen.get(base) ?? 0) + 1;
        seen.set(base, count);
        node.properties = {
          ...node.properties,
          id: count === 1 ? base : `${base}-${count}`,
        };
      }
      for (const child of node.children ?? []) {
        walk(child);
      }
    };
    walk(tree);
  };
}

const docs = defineCollection({
  name: "staffdocs",
  directory: "src/content/docs",
  include: "**/*.mdx",
  schema: z.object({
    content: z.string(),
    title: z.string(),
    description: z.string().optional().default(""),
  }),
  transform: async (page, context) => {
    const mdxOptions: ExtendedMdxOptions = {
      remarkPlugins: [remarkGfm, mdxAnnotations.remark],
      rehypePlugins: [mdxAnnotations.rehype, rehypeH2Ids],
      recmaPlugins: [mdxAnnotations.recma],
    };
    const body = await compileMDX(context, page, mdxOptions);
    return { ...page, body };
  },
});

export default defineConfig({ content: [docs] });
