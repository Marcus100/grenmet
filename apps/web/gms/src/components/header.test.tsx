import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Header } from "@/components/header";
import type { AlertsResult, GreenStatus } from "@/lib/cap-alerts";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/components/desktop-nav", () => ({ DesktopNav: () => null }));
vi.mock("@/components/site-search", () => ({ SiteSearch: () => null }));
vi.mock("@/components/theme-toggle", () => ({ ThemeToggle: () => null }));

const NO_GREEN: GreenStatus = {
  status: "ok",
  count: 0,
  other: 0,
  complete: true,
};
const FLEX_CLASS = /(^|\s)flex(\s|$)/u;
const HIDDEN_CLASS = /(^|\s)hidden(\s|$)/u;
const ONE_ACTIVE = /Be prepared · 1 active/u;
const OUTAGE = /We cannot load alerts right now/u;

const ACTIVE: AlertsResult = {
  activeCount: 1,
  groups: [
    {
      alerts: [
        {
          areas: [],
          event: "Flood Warning",
          expires: null,
          headline: "Flooding expected",
          identifier: "a",
          severity: "Severe",
          status: "Actual",
        },
      ],
      name: "Flood",
    },
  ],
  status: "ok",
};

describe("Header", () => {
  it("keeps the bottom tab bar off the website; the menu button opens the drawer", () => {
    render(
      <Header
        alerts={{ activeCount: 0, groups: [], status: "ok" }}
        green={NO_GREEN}
      />
    );
    expect(
      screen.queryByRole("navigation", { name: "Quick links" })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Open navigation" })
    ).toBeInTheDocument();
  });

  it("turns the menu button into a close button in place", () => {
    render(
      <Header
        alerts={{ activeCount: 0, groups: [], status: "ok" }}
        green={NO_GREEN}
      />
    );
    const button = screen.getByRole("button", { name: "Open navigation" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(button);
    expect(button).toHaveAccessibleName("Close navigation");
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Site menu")).toBeInTheDocument();
  });

  it("returns focus to the menu button when Escape closes the menu", () => {
    render(
      <Header
        alerts={{ activeCount: 0, groups: [], status: "ok" }}
        green={NO_GREEN}
      />
    );
    const button = screen.getByRole("button", { name: "Open navigation" });
    fireEvent.click(button);
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(button).toHaveAccessibleName("Open navigation");
    expect(button).toHaveFocus();
  });

  it("shows the alert status in the bar on every width", () => {
    render(
      <Header
        alerts={{ activeCount: 0, groups: [], status: "ok" }}
        green={NO_GREEN}
      />
    );
    const status = screen
      .getAllByRole("link")
      .find((link) => link.getAttribute("href") === "/alerts");
    expect(status?.className).toMatch(FLEX_CLASS);
    expect(status?.className).not.toMatch(HIDDEN_CLASS);
  });
});

const SIGN_IN = /^Sign in/u;
const UNITS = /^Units:/u;

describe("Header has no account controls", () => {
  it("never shows a sign-in button, on any width", () => {
    render(
      <Header
        alerts={{ activeCount: 0, groups: [], status: "ok" }}
        green={NO_GREEN}
      />
    );
    expect(
      screen.queryByRole("button", { name: SIGN_IN })
    ).not.toBeInTheDocument();
  });

  it("never shows the units switch in the header; it lives in the home card", () => {
    render(
      <Header
        alerts={{ activeCount: 0, groups: [], status: "ok" }}
        green={NO_GREEN}
      />
    );
    expect(
      screen.queryByRole("button", { name: UNITS })
    ).not.toBeInTheDocument();
  });
});

describe("Header with a streamed warning feed", () => {
  it("renders at once and says it is checking, never all-clear", () => {
    const pending = new Promise<AlertsResult>(() => undefined);
    render(<Header alerts={pending} green={NO_GREEN} />);
    expect(
      screen.getByRole("button", { name: "Open navigation" })
    ).toBeInTheDocument();
    expect(screen.getAllByText("Checking warnings…")).toHaveLength(2);
    expect(screen.queryByText("No active alerts")).not.toBeInTheDocument();
    expect(screen.queryByText("View alerts")).not.toBeInTheDocument();
  });

  it("reserves the answer's width while checking, so the bar does not shift", () => {
    const pending = new Promise<AlertsResult>(() => undefined);
    render(<Header alerts={pending} green={NO_GREEN} />);
    const widths = screen
      .getAllByText("Checking warnings…")
      .map((word) => word.closest("a")?.className ?? "");
    expect(widths.some((name) => name.includes("xl:min-w-44"))).toBe(true);
    expect(widths.some((name) => name.includes("lg:min-w-44"))).toBe(true);
  });

  it("swaps in the feed's answer when it arrives", async () => {
    const alerts = Promise.resolve(ACTIVE);
    await act(() => {
      render(<Header alerts={alerts} green={NO_GREEN} />);
    });
    expect(await screen.findByText("View alerts")).toBeInTheDocument();
    expect(screen.getAllByText(ONE_ACTIVE).length).toBeGreaterThan(0);
    expect(screen.queryByText("Checking warnings…")).not.toBeInTheDocument();
  });

  it("keeps the outage wording when the feed is unavailable", async () => {
    const alerts = Promise.resolve<AlertsResult>({ status: "unavailable" });
    await act(() => {
      render(<Header alerts={alerts} green={NO_GREEN} />);
    });
    expect(await screen.findByText(OUTAGE)).toBeInTheDocument();
    expect(screen.getAllByText("Alerts unavailable").length).toBeGreaterThan(0);
  });
});

describe("Header menu focus", () => {
  function renderWithPage() {
    return render(
      <>
        <Header
          alerts={{ activeCount: 0, groups: [], status: "ok" }}
          green={NO_GREEN}
        />
        <main>
          <a href="/behind">Page behind the menu</a>
        </main>
      </>
    );
  }

  it("names the open menu, moves focus into it and hides the page behind", () => {
    renderWithPage();
    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));

    const menu = screen.getByRole("dialog", { name: "Site menu" });
    expect(menu).toContainElement(document.activeElement as HTMLElement);
    expect(screen.getByRole("main", { hidden: true })).toHaveAttribute("inert");
  });

  it("keeps Tab between the menu button and the menu, and frees the page on close", () => {
    renderWithPage();
    const button = screen.getByRole("button", { name: "Open navigation" });
    fireEvent.click(button);

    button.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(screen.getByRole("dialog", { name: "Site menu" })).toContainElement(
      document.activeElement as HTMLElement
    );
    expect(button).not.toHaveAttribute("inert");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(button).toHaveFocus();
    expect(screen.getByRole("main")).not.toHaveAttribute("inert");
  });
});
