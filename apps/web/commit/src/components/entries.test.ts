import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Breaking,
  Entry,
  Fixed,
  Improved,
  New,
  Notice,
  postComponents,
} from "./entries";

const html = (node: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(node);

describe("Entry", () => {
  it("shows the app label and availability badge with the text", () => {
    const out = html(
      createElement(Entry, { app: "bookings", status: "preview" }, "Added it.")
    );
    expect(out).toContain("Bookings");
    expect(out).toContain("Preview");
    expect(out).toContain("Added it.");
  });

  it("names each availability state", () => {
    for (const [status, label] of [
      ["live", "Live"],
      ["preview", "Preview"],
      ["coming-soon", "Coming soon"],
    ] as const) {
      expect(html(createElement(Entry, { status }, "x"))).toContain(label);
    }
  });

  it("renders without a label or badge", () => {
    const out = html(createElement(Entry, null, "Fixed it."));
    expect(out).toContain("Fixed it.");
    expect(out).not.toContain("Live");
  });
});

describe("sections", () => {
  it("render a heading with a stable id and link, and a list", () => {
    const { New: Section } = postComponents("v1-22-0");
    const out = html(
      createElement(Section, null, createElement(Entry, null, "a"))
    );
    expect(out).toContain('id="v1-22-0-new"');
    expect(out).toContain('href="#v1-22-0-new"');
    expect(out).toContain("<ul");
    expect(out).toContain("<li");
  });

  it("title New, Improved, Fixed and Breaking changes and notices", () => {
    const heads = [
      [New, "New"],
      [Improved, "Improved"],
      [Fixed, "Fixed"],
      [Breaking, "Breaking changes and notices"],
    ] as const;
    for (const [Section, title] of heads) {
      const out = html(createElement(Section, { prefix: "p" }, "x"));
      expect(out).toContain(`>${title}`);
    }
  });
});

describe("Notice", () => {
  it("says what the reader needs to do", () => {
    const out = html(
      createElement(Notice, { action: "Sign in again." }, "Sessions reset.")
    );
    expect(out).toContain("Sessions reset.");
    expect(out).toContain("What you need to do");
    expect(out).toContain("Sign in again.");
  });
});
