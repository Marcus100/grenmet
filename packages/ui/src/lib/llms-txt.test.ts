import { describe, expect, it } from "vitest";
import { llmsPlain, llmsText, llmsTxtResponse } from "./llms-txt";

describe("llmsPlain", () => {
  it("flattens to one line and strips Markdown syntax", () => {
    expect(llmsPlain("a\n\n b  [c](d) <e> `f` *g* _h_ \\")).toBe(
      "a b c(d) e f *g* _h_"
    );
    expect(llmsPlain("## heading\nline")).toBe("heading line");
    expect(llmsPlain(null)).toBe("");
  });
});

describe("llmsText", () => {
  const base = {
    name: "Barrels Events",
    summary: "Events in Grenada.",
  };

  it("writes the llmstxt.org header, details and sections", () => {
    const text = llmsText({
      ...base,
      details: "Made by Barrels Grenada.",
      sections: [
        {
          heading: "Events",
          links: [
            {
              title: "Spicemas",
              url: "https://events.barrels.gd/e/spicemas",
              description: "August",
            },
            { title: "Quiz", url: "https://events.barrels.gd/e/quiz" },
          ],
        },
      ],
    });
    expect(text).toBe(
      [
        "# Barrels Events",
        "",
        "> Events in Grenada.",
        "",
        "Made by Barrels Grenada.",
        "",
        "## Events",
        "",
        "- [Spicemas](https://events.barrels.gd/e/spicemas): August",
        "- [Quiz](https://events.barrels.gd/e/quiz)",
        "",
      ].join("\n")
    );
  });

  it("drops links with no title or a non-absolute URL", () => {
    const text = llmsText({
      ...base,
      sections: [
        {
          heading: "Events",
          links: [
            { title: " ", url: "https://events.barrels.gd/a" },
            { title: "Relative", url: "/b" },
            { title: "Script", url: "javascript:alert(1)" },
            { title: "Spaced", url: "https://x.example/a b" },
          ],
          empty: "No events yet.",
        },
      ],
    });
    expect(text).toContain("## Events\n\nNo events yet.\n");
    expect(text).not.toContain("Relative");
    expect(text).not.toContain("javascript");
  });

  it("leaves out an empty section that has no empty sentence", () => {
    const text = llmsText({
      ...base,
      sections: [{ heading: "Groups", links: [] }],
    });
    expect(text).not.toContain("Groups");
  });

  it("keeps author-typed titles out of Markdown link syntax", () => {
    const text = llmsText({
      ...base,
      sections: [
        {
          heading: "Events",
          links: [
            {
              title: "Evil](https://x.example) [",
              url: "https://events.barrels.gd/e/1",
            },
          ],
        },
      ],
    });
    expect(text).not.toContain("](https://x.example");
  });
});

describe("llmsText links", () => {
  it("percent-encodes parentheses and drops a repeated URL and title in the same section", () => {
    const text = llmsText({
      name: "A",
      summary: "B",
      sections: [
        {
          heading: "Alerts",
          links: [
            { title: "One", url: "https://a.example/alerts/x(1)" },
            { title: "One", url: "https://a.example/alerts/x(1)" },
            { title: "Two", url: "https://a.example/alerts/x(1)" },
          ],
        },
      ],
    });
    expect(text.split("[One]").length - 1).toBe(1);
    expect(text).toContain("- [One](https://a.example/alerts/x%281%29)");
    expect(text).toContain("- [Two](https://a.example/alerts/x%281%29)");
  });

  it("keeps hand-written summary and details as written, on one line", () => {
    const text = llmsText({
      name: "A",
      summary: "Book at https://x.example/my_page\nnow",
      details: "Email first_last@x.example.",
      sections: [],
    });
    expect(text).toContain("> Book at https://x.example/my_page now");
    expect(text).toContain("Email first_last@x.example.");
  });
});

describe("llmsTxtResponse", () => {
  it("is plain text, cached for an hour when complete and never stored otherwise", async () => {
    const ok = llmsTxtResponse("# A\n");
    expect(ok.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(ok.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(await ok.text()).toBe("# A\n");
    expect(llmsTxtResponse("# A\n", false).headers.get("Cache-Control")).toBe(
      "no-store"
    );
    expect(
      llmsTxtResponse("# A\n", true, 60).headers.get("Cache-Control")
    ).toBe("public, max-age=60");
  });
});
