// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  hasInstallPrompt,
  subscribeInstallPrompt,
  takeInstallPrompt,
} from "./install-prompt";

function promptEvent() {
  return Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
    prompt: vi.fn(async () => undefined),
  });
}

afterEach(() => {
  takeInstallPrompt();
});

describe("the browser's install prompt", () => {
  it("is caught before anything subscribes, and the browser's banner is stopped", () => {
    expect(hasInstallPrompt()).toBe(false);
    const event = promptEvent();

    window.dispatchEvent(event);

    expect(hasInstallPrompt()).toBe(true);
    expect(event.defaultPrevented).toBe(true);
  });

  it("is handed over once", () => {
    const event = promptEvent();
    window.dispatchEvent(event);

    expect(takeInstallPrompt()).toBe(event);
    expect(takeInstallPrompt()).toBeNull();
    expect(hasInstallPrompt()).toBe(false);
  });

  it("is forgotten once the app is installed", () => {
    window.dispatchEvent(promptEvent());
    window.dispatchEvent(new Event("appinstalled"));
    expect(hasInstallPrompt()).toBe(false);
  });

  it("ignores an event that carries no prompt", () => {
    window.dispatchEvent(new Event("beforeinstallprompt"));
    expect(hasInstallPrompt()).toBe(false);
  });

  it("tells subscribers when a prompt arrives and when it is taken", () => {
    const listener = vi.fn();
    const stop = subscribeInstallPrompt(listener);

    window.dispatchEvent(promptEvent());
    expect(listener).toHaveBeenCalledTimes(1);
    takeInstallPrompt();
    expect(listener).toHaveBeenCalledTimes(2);
    // Nothing waiting: taking again changes nothing.
    takeInstallPrompt();
    expect(listener).toHaveBeenCalledTimes(2);

    stop();
    window.dispatchEvent(promptEvent());
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
