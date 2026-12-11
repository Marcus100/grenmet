import { MDXContent } from "@content-collections/mdx/react";
import {
  DocsButton,
  DocsLink,
  Guides,
  HeroPattern,
  Libraries,
  Note,
  Resources,
} from "./docs-components";
import { DocsProse } from "./docs-prose";

const components = {
  a: DocsLink,
  Button: DocsButton,
  Guides,
  HeroPattern,
  Libraries,
  Note,
  Resources,
  wrapper: DocsProse,
};

/** Renders a page compiled at build time (content-collections.ts). */
export function DocsMdxContent({ code }: { code: string }) {
  return <MDXContent code={code} components={components} />;
}
