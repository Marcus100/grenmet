// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShareAlertButton } from "./share-alert-button";

function setNavigator(extra: Record<string, unknown>) {
  Object.defineProperty(window, "navigator", {
    configurable: true,
    value: { ...window.navigator, ...extra },
  });
}

beforeEach(() => {
  window.history.replaceState(null, "", "/alerts/w1");
});

afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(window, "navigator", {
    configurable: true,
    value: globalThis.navigator,
  });
});

describe("ShareAlertButton", () => {
  it("opens the Web Share sheet with the alert title and page address", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn();
    setNavigator({ share, clipboard: { writeText } });

    render(<ShareAlertButton title="High wind warning" />);
    fireEvent.click(screen.getByRole("button", { name: "Share this alert" }));

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share).toHaveBeenCalledWith({
      title: "High wind warning",
      url: window.location.href,
    });
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("copies the link when Web Share is not available", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share: undefined, clipboard: { writeText } });

    render(<ShareAlertButton title="High wind warning" />);
    fireEvent.click(screen.getByRole("button", { name: "Share this alert" }));

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Link copied.")
    );
    expect(writeText).toHaveBeenCalledWith(window.location.href);
  });

  it("copies the link when the share sheet fails with an error", async () => {
    const share = vi.fn().mockRejectedValue(new Error("not allowed"));
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share, clipboard: { writeText } });

    render(<ShareAlertButton title="High wind warning" />);
    fireEvent.click(screen.getByRole("button", { name: "Share this alert" }));

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Link copied.")
    );
    expect(writeText).toHaveBeenCalledWith(window.location.href);
  });

  it("shows the address to copy by hand when neither share nor clipboard works", async () => {
    setNavigator({ share: undefined, clipboard: undefined });

    render(<ShareAlertButton title="High wind warning" />);
    fireEvent.click(screen.getByRole("button", { name: "Share this alert" }));

    const field = await screen.findByRole("textbox", {
      name: "Copy this link",
    });
    expect((field as HTMLInputElement).value).toBe(window.location.href);
    expect((field as HTMLInputElement).readOnly).toBe(true);
  });

  it("stays quiet when the reader cancels the share sheet", async () => {
    const abort = Object.assign(new Error("cancelled"), { name: "AbortError" });
    const share = vi.fn().mockRejectedValue(abort);
    const writeText = vi.fn();
    setNavigator({ share, clipboard: { writeText } });

    render(<ShareAlertButton title="High wind warning" />);
    fireEvent.click(screen.getByRole("button", { name: "Share this alert" }));

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("makes no third-party requests and adds no script tags", () => {
    const before = document.querySelectorAll("script").length;
    render(<ShareAlertButton title="High wind warning" />);
    expect(document.querySelectorAll("script").length).toBe(before);
  });
});
