import { readFileSync } from "node:fs";
import path from "node:path";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { SiteSearch } from "@/components/site-search";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

// The dialog is code-split (next/dynamic). Warm its file once so opening it
// does not wait on a cold import under a loaded parallel run. Lazy loading is
// still asserted below: nothing renders the dialog until search is opened.
beforeAll(async () => {
  await import("@/components/site-search-dialog");
});

const RADAR = /^Radar/u;
const SARGASSUM = /Sargassum season/u;

beforeEach(() => {
  // cmdk measures and scrolls its list; jsdom has neither API.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  );
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        articles: [
          {
            title: "Sargassum season",
            summary: "What to expect",
            href: "/explore/news/sargassum-season",
            section: "Stories",
          },
        ],
      })
    )
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  push.mockReset();
});

describe("SiteSearch", () => {
  it("opens with the / key and goes to the chosen page", async () => {
    const user = userEvent.setup();
    render(<SiteSearch />);

    await user.keyboard("/");
    const input = await screen.findByRole("combobox", {
      name: "Search the GMS website",
    });
    await user.type(input, "radar");

    await user.click(await screen.findByRole("option", { name: RADAR }));
    expect(push).toHaveBeenCalledWith("/weather/radar");
  });

  it("searches published articles too", async () => {
    const user = userEvent.setup();
    render(<SiteSearch />);
    await user.click(screen.getByRole("button", { name: "Search the site" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/search"));

    await user.type(
      await screen.findByRole("combobox", { name: "Search the GMS website" }),
      "sargassum season"
    );
    expect(
      await screen.findByRole("option", { name: SARGASSUM })
    ).toBeInTheDocument();
  });

  it("still searches pages when the article feed fails", async () => {
    // Replaces only fetch; ResizeObserver from beforeEach stays stubbed.
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline")))
    );
    const user = userEvent.setup();
    render(<SiteSearch />);
    await user.click(screen.getByRole("button", { name: "Search the site" }));
    await user.type(
      await screen.findByRole("combobox", { name: "Search the GMS website" }),
      "radar"
    );
    expect(
      await screen.findByRole("option", { name: RADAR })
    ).toBeInTheDocument();
  });

  it("renders only the button until search is opened", () => {
    render(<SiteSearch />);
    expect(
      screen.getByRole("button", { name: "Search the site" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not open from the / key while the visitor is typing", async () => {
    const user = userEvent.setup();
    render(
      <>
        <SiteSearch />
        <input aria-label="Another field" />
      </>
    );
    await user.type(screen.getByLabelText("Another field"), "a/b");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByLabelText("Another field")).toHaveValue("a/b");
  });

  it("closes on Escape and opens again", async () => {
    const user = userEvent.setup();
    render(<SiteSearch />);
    await user.click(screen.getByRole("button", { name: "Search the site" }));
    await screen.findByRole("combobox", { name: "Search the GMS website" });

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());

    await user.keyboard("/");
    expect(
      await screen.findByRole("combobox", { name: "Search the GMS website" })
    ).toBeInTheDocument();
  });

  it("keeps the dialog code out of the file every page loads", () => {
    const source = readFileSync(
      path.resolve(import.meta.dirname, "site-search.tsx"),
      "utf8"
    );
    expect(source).toContain('import("@/components/site-search-dialog")');
    expect(source).not.toContain("components/ui/command");
    expect(source).not.toContain("@/lib/search");
  });
});
