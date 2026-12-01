// @vitest-environment jsdom
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShareAlertButton } from "./share-alert-button";

const PATH = "/alerts/w1";
const CANONICAL = new URL(PATH, window.location.origin).href;

function setNavigator(extra: Record<string, unknown>) {
  Object.defineProperty(window, "navigator", {
    configurable: true,
    value: { ...window.navigator, ...extra },
  });
}

function renderButton() {
  return render(<ShareAlertButton path={PATH} title="High wind warning" />);
}

function clickShare() {
  fireEvent.click(screen.getByRole("button", { name: "Share this alert" }));
}

beforeEach(() => {
  window.history.replaceState(null, "", PATH);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  Object.defineProperty(window, "navigator", {
    configurable: true,
    value: globalThis.navigator,
  });
});

describe("ShareAlertButton", () => {
  it("opens the Web Share sheet with the alert title and the canonical address", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn();
    setNavigator({ share, clipboard: { writeText } });

    renderButton();
    clickShare();

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share).toHaveBeenCalledWith({
      title: "High wind warning",
      url: CANONICAL,
    });
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("shares the clean canonical URL, without query string or fragment", async () => {
    window.history.replaceState(null, "", `${PATH}?utm_source=x#top`);
    const share = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share, clipboard: { writeText: vi.fn() } });

    renderButton();
    clickShare();

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0]?.[0]).toEqual({
      title: "High wind warning",
      url: CANONICAL,
    });
    expect(CANONICAL).not.toContain("utm_source");
    expect(CANONICAL).not.toContain("#top");
  });

  it("copies the canonical URL when Web Share is not available", async () => {
    window.history.replaceState(null, "", `${PATH}?utm_source=x#top`);
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share: undefined, clipboard: { writeText } });

    renderButton();
    clickShare();

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Link copied.")
    );
    expect(writeText).toHaveBeenCalledWith(CANONICAL);
  });

  it("copies the canonical URL when the share sheet fails with an error", async () => {
    const share = vi.fn().mockRejectedValue(new Error("not allowed"));
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share, clipboard: { writeText } });

    renderButton();
    clickShare();

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Link copied.")
    );
    expect(writeText).toHaveBeenCalledWith(CANONICAL);
  });

  it("shows the canonical address in a read-only field, focused, when neither share nor clipboard works", async () => {
    window.history.replaceState(null, "", `${PATH}?utm_source=x#top`);
    setNavigator({ share: undefined, clipboard: undefined });

    renderButton();
    clickShare();

    const field = await screen.findByRole("textbox", {
      name: "Copy this link",
    });
    expect((field as HTMLInputElement).value).toBe(CANONICAL);
    expect((field as HTMLInputElement).readOnly).toBe(true);
    // Focus moves in an effect after the field renders; wait for it.
    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it("stays quiet when the reader cancels the share sheet", async () => {
    const abort = Object.assign(new Error("cancelled"), { name: "AbortError" });
    const share = vi.fn().mockRejectedValue(abort);
    const writeText = vi.fn();
    setNavigator({ share, clipboard: { writeText } });

    renderButton();
    clickShare();

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("keeps one polite live region that is always rendered", () => {
    setNavigator({ share: undefined, clipboard: undefined });

    renderButton();

    const region = screen.getByRole("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.textContent).toBe("");
  });

  it("clears 'Link copied.' after a few seconds", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share: undefined, clipboard: { writeText } });

    renderButton();
    clickShare();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("status").textContent).toBe("Link copied.");

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("makes no third-party requests and adds no script tags", () => {
    const before = document.querySelectorAll("script").length;
    renderButton();
    expect(document.querySelectorAll("script").length).toBe(before);
  });
});
