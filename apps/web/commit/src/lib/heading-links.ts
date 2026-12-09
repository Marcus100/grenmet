// Rehype plugin run by Content Collections at build time: every `###` heading
// gets a stable id and a plain `#id` link after its text (reachable with the
// keyboard, no client script). Ids carry the post's file name as a prefix so
// they stay unique on the home page, where every post is on one page.
// Imported by `content-collections.ts`, so keep it free of `@/` aliases.

export interface HastNode {
  children?: HastNode[];
  properties?: Record<string, unknown>;
  tagName?: string;
  type: string;
  value?: string;
}

const NON_ALPHANUMERIC = /[^a-z0-9]+/gu;
const EDGE_HYPHENS = /^-+|-+$/gu;

export function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(NON_ALPHANUMERIC, "-")
    .replace(EDGE_HYPHENS, "");
  return slug || "section";
}

function textOf(node: HastNode): string {
  if (node.type === "text") {
    return node.value ?? "";
  }
  return (node.children ?? []).map(textOf).join("");
}

export function rehypeHeadingLinks({ prefix }: { prefix: string }) {
  return (tree: HastNode): void => {
    const used = new Map<string, number>();
    const visit = (node: HastNode): void => {
      if (node.type === "element" && node.tagName === "h3") {
        const text = textOf(node).trim();
        const base = `${prefix}-${slugify(text)}`;
        const count = (used.get(base) ?? 0) + 1;
        used.set(base, count);
        const id = count === 1 ? base : `${base}-${count}`;
        node.properties = { ...node.properties, id };
        node.children = [
          ...(node.children ?? []),
          {
            type: "element",
            tagName: "a",
            properties: {
              href: `#${id}`,
              className: ["heading-link"],
              ariaLabel: `Link to ${text}`,
            },
            children: [{ type: "text", value: "#" }],
          },
        ];
        return;
      }
      for (const child of node.children ?? []) {
        visit(child);
      }
    };
    visit(tree);
  };
}
