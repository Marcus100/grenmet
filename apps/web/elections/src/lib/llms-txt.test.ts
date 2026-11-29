import { describe, expect, it } from "vitest";
import { buildLlmsText } from "./llms-txt";
import { STATIC_PUBLIC_PATHS } from "./sitemap";

const SITE = "https://elections.barrels.gd";

describe("elections llms.txt", () => {
  const text = buildLlmsText(SITE, {
    constituencies: [
      { slug: "st-george-north-west", name: "St George North West" },
    ],
    elections: [
      { slug: "2022", title: "2022 general election", date: "23 June 2022" },
    ],
    guides: [
      {
        slug: "how-elections-work",
        title: "How elections work",
        question: "What are we choosing?",
      },
    ],
    updates: [
      {
        slug: "october",
        title: "October update",
        dek: "46 nominees.",
        at: "2026-10-28",
      },
    ],
  });

  it("starts with the llmstxt.org header", () => {
    expect(text.startsWith("# Elections Grenada\n\n> ")).toBe(true);
  });

  it("links every fixed page except the home and search pages", () => {
    for (const path of STATIC_PUBLIC_PATHS) {
      if (path !== "/" && path !== "/search") {
        expect(text).toContain(`(${SITE}${path})`);
      }
    }
  });

  it("links each constituency, election, guide and update", () => {
    expect(text).toContain(
      "- [St George North West](https://elections.barrels.gd/constituencies/st-george-north-west)"
    );
    expect(text).toContain(
      "- [2022 general election](https://elections.barrels.gd/elections/2022): 23 June 2022"
    );
    expect(text).toContain(
      "- [How elections work](https://elections.barrels.gd/learn/how-elections-work): What are we choosing?"
    );
    expect(text).toContain(
      "- [October update](https://elections.barrels.gd/updates/october): 2026-10-28. 46 nominees."
    );
  });
});
