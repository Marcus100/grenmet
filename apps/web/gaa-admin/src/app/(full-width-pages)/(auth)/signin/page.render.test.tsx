import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`redirect:${url}`);
  })
);
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/auth-redirect", () => ({
  getSafeLocalReturnTo: (value: string | null) =>
    value?.startsWith("/") && !value.startsWith("//") ? value : null,
  readQueryParam: (value: unknown) =>
    typeof value === "string" ? value : null,
}));

import SignIn from "./page";

async function renderPage(query: Record<string, string | undefined>) {
  const element = await SignIn({
    searchParams: Promise.resolve(query),
  });
  return render(element);
}

describe("/signin after a failed hand-off", () => {
  it("shows what happened instead of redirecting again", async () => {
    redirect.mockClear();
    await renderPage({ sign_in: "expired", returnTo: "/hr/forms" });

    expect(redirect).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { name: "Sign-in did not finish" })
    ).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "The sign-in link expired or was refused"
    );
  });

  it("offers a retry link to /signin without the expired flag, keeping returnTo", async () => {
    await renderPage({ sign_in: "expired", returnTo: "/hr/forms" });

    const retry = screen.getByRole("link", { name: "Try again" });
    expect(retry.getAttribute("href")).toBe("/signin?returnTo=%2Fhr%2Fforms");
    expect(retry.getAttribute("href")).not.toContain("sign_in");
  });

  it("falls back to the home page for the retry link without returnTo", async () => {
    await renderPage({ sign_in: "expired" });

    expect(
      screen.getByRole("link", { name: "Try again" }).getAttribute("href")
    ).toBe("/signin?returnTo=%2F");
  });

  it("still starts single sign-on when the flag is absent", async () => {
    redirect.mockClear();
    await expect(renderPage({ returnTo: "/" })).rejects.toThrow(
      "redirect:/auth/start?returnTo=%2F"
    );
  });
});
