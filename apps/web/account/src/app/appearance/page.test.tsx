import { ThemeProvider } from "@barrelsgd/ui/components/theme-provider";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/account-page", () => ({
  AccountPage: ({
    children,
    current,
    title,
  }: {
    children: React.ReactNode;
    current: string;
    title: string;
  }) => (
    <main data-current={current}>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

import AppearancePage from "./page";

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = "";
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      matches: false,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    }))
  );
});

describe("AppearancePage", () => {
  it("holds the theme choice that used to be on the home page", () => {
    render(
      <ThemeProvider>
        <AppearancePage />
      </ThemeProvider>
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Appearance" })
    ).toBeInTheDocument();
    // It sits under Home with the other preferences, like notifications.
    expect(screen.getByRole("main").dataset.current).toBe("home");
    expect(screen.getByRole("group", { name: "Theme" })).toBeInTheDocument();
    for (const name of ["Light", "Dark", "System"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "System" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  it("stores the choice in this browser", () => {
    render(
      <ThemeProvider>
        <AppearancePage />
      </ThemeProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Dark" }));

    expect(localStorage.getItem("theme")).toBe("dark");
    expect(document.documentElement).toHaveClass("dark");
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });
});
