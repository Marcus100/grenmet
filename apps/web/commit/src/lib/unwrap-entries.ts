// Remark plugin run by Content Collections at build time. MDX parses
// `<Entry>` lines written one after another inside `<New>` (or Improved,
// Fixed, Breaking) as inline elements in ONE paragraph, which would render a
// `<p>` inside the section's `<ul>`. This replaces that paragraph with its
// elements as flow elements, dropping the whitespace between them.
// Imported by `content-collections.ts`, so keep it free of `@/` aliases.

export interface MdastNode {
  children?: MdastNode[];
  name?: string | null;
  type: string;
  value?: string;
}

const SECTIONS = new Set(["New", "Improved", "Fixed", "Breaking"]);

export function remarkUnwrapEntries() {
  return (tree: MdastNode): void => {
    const visit = (node: MdastNode): void => {
      if (!node.children) {
        return;
      }
      if (
        node.type === "mdxJsxFlowElement" &&
        node.name &&
        SECTIONS.has(node.name)
      ) {
        node.children = node.children.flatMap((child) => {
          if (child.type !== "paragraph") {
            return [child];
          }
          return (child.children ?? [])
            .filter(
              (c) => !(c.type === "text" && (c.value ?? "").trim() === "")
            )
            .map((c) =>
              c.type === "mdxJsxTextElement"
                ? { ...c, type: "mdxJsxFlowElement" }
                : c
            );
        });
      }
      for (const child of node.children) {
        visit(child);
      }
    };
    visit(tree);
  };
}
