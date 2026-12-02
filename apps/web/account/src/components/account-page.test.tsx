import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireSession = vi.hoisted(() => vi.fn());
const getPhoto = vi.hoisted(() => vi.fn());
const reportError = vi.hoisted(() => vi.fn());

vi.mock("@/lib/session", () => ({ requireSession }));
vi.mock("@/lib/profile-photo-api", () => ({ getMyProfilePhotoOnce: getPhoto }));
vi.mock("@/lib/report-error", () => ({ reportError }));
vi.mock("@/components/account-shell", () => ({
  AccountShell: ({
    children,
    email,
    photoSrc,
  }: {
    children: React.ReactNode;
    email: string;
    photoSrc: string | null;
  }) => (
    <div data-email={email} data-photo={photoSrc ?? ""} data-testid="shell">
      {children}
    </div>
  ),
}));

import { AccountPage } from "./account-page";

const SESSION = { accessToken: "tok", email: "a@example.com", name: "A" };

beforeEach(() => vi.clearAllMocks());

describe("AccountPage", () => {
  it("gives the header the person's photo, like the home page", async () => {
    requireSession.mockResolvedValue(SESSION);
    getPhoto.mockResolvedValue({ version: "v7" });
    render(
      await AccountPage({ children: "x", current: "apps", title: "Apps" })
    );
    expect(screen.getByTestId("shell").dataset.photo).toContain("v=v7");
    expect(screen.getByTestId("shell").dataset.email).toBe("a@example.com");
  });

  it("falls back to initials and reports when the photo cannot be read", async () => {
    requireSession.mockResolvedValue(SESSION);
    getPhoto.mockRejectedValue(new Error("down"));
    render(
      await AccountPage({ children: "x", current: "apps", title: "Apps" })
    );
    expect(screen.getByTestId("shell").dataset.photo).toBe("");
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      "account-header-photo"
    );
  });

  it("sends a signed-out visitor to sign in instead of rendering", async () => {
    requireSession.mockRejectedValue(new Error("REDIRECT /signin"));
    await expect(
      AccountPage({ children: "x", current: "apps", title: "Apps" })
    ).rejects.toThrow("REDIRECT");
  });
});
