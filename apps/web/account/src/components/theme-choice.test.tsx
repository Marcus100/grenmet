import { ThemeChoice } from "@barrelsgd/ui/components/theme-choice";
import { ThemeProvider } from "@barrelsgd/ui/components/theme-provider";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

describe("ThemeChoice", () => {
  it("follows the device by default", () => {
    render(
      <ThemeProvider>
        <ThemeChoice />
      </ThemeProvider>
    );
    expect(screen.getByRole("button", { name: "System" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  it("stores the choice and sets the dark class", () => {
    const { unmount } = render(
      <ThemeProvider>
        <ThemeChoice />
      </ThemeProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "Dark" }));
    expect(localStorage.getItem("theme")).toBe("dark");
    expect(document.documentElement).toHaveClass("dark");

    // A fresh mount (a reload) reads the stored choice back.
    unmount();
    render(
      <ThemeProvider>
        <ThemeChoice />
      </ThemeProvider>
    );
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });
});
