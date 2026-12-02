import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { searchAccount } from "@/lib/account-search";
import { AccountSearch } from "./account-search";

const NO_MATCH = /Nothing matches/u;
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

describe("searchAccount", () => {
  it("returns nothing for an empty query", () => {
    expect(searchAccount("   ")).toEqual([]);
  });

  it("matches titles and keywords, case-insensitively, on every word", () => {
    const titles = searchAccount("PASSWORD").map((entry) => entry.title);
    expect(titles).toContain("Password");
    expect(searchAccount("lost device").map((e) => e.title)).toEqual([
      "Recovery codes",
    ]);
    expect(searchAccount("zzzz")).toEqual([]);
  });
});

function type(value: string, name?: string) {
  fireEvent.change(screen.getByRole("searchbox", name ? { name } : {}), {
    target: { value },
  });
}

describe("AccountSearch", () => {
  it("filters as you type and links each match", () => {
    render(<AccountSearch />);
    expect(screen.queryByRole("link")).toBeNull();

    type("sessions", "Search your Barrels account");
    expect(screen.getByRole("link", { name: "Sessions" })).toHaveAttribute(
      "href",
      "/security/sessions"
    );
    expect(screen.queryByRole("link", { name: "Rewards" })).toBeNull();
  });

  it("says when nothing matches", () => {
    render(<AccountSearch />);
    type("qqq");
    expect(screen.getByText(NO_MATCH)).toBeInTheDocument();
  });

  it("opens the first match on Enter", () => {
    render(<AccountSearch />);
    type("rewards");
    fireEvent.submit(screen.getByRole("searchbox"));
    expect(push).toHaveBeenCalledWith("/rewards");
  });
});
