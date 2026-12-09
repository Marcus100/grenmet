// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { takeInstallPrompt } from "../lib/install-prompt";
import {
  INSTALL_FIRST_SNOOZE_DAYS,
  INSTALL_REPEAT_SNOOZE_DAYS,
  installHintDue,
  installStateKey,
  markInstallValue,
} from "../lib/install-state";
import { InstallHint } from "./install-hint";

const APP = "bus";
const TITLE = "Install the bus app";
const BENEFIT = "Add the bus app to your home screen to open it in one tap.";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
/** Tailwind positions that would lift the hint out of the page's flow. */
const OUT_OF_FLOW = /\b(?:fixed|absolute|sticky)\b/u;
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
/** The clock every test starts on. Only Date is controlled; nothing sleeps. */
const START = Date.UTC(2026, 11, 5, 12);

function standalone(value: boolean) {
  window.matchMedia = vi.fn(
    () => ({ matches: value }) as unknown as MediaQueryList
  );
}

function onIphone() {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPHONE);
}

/** Chrome offers its install prompt. Returns the prompt, to count its calls. */
function browserOffersInstall(outcome: "accepted" | "dismissed" = "accepted") {
  const prompt = vi.fn(async () => undefined);
  const event = Object.assign(new Event("beforeinstallprompt"), {
    prompt,
    userChoice: Promise.resolve({ outcome }),
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return prompt;
}

function hint() {
  return screen.queryByRole("region", { name: TITLE });
}

function show(afterVisits?: number) {
  return render(
    <InstallHint
      afterVisits={afterVisits}
      appId={APP}
      benefit={BENEFIT}
      title={TITLE}
    />
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  localStorage.clear();
  standalone(false);
});

afterEach(() => {
  cleanup();
  // A prompt left waiting by one test must not reach the next.
  takeInstallPrompt();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("when the hint shows", () => {
  it("shows nothing on a first load, on Android or iPhone", () => {
    browserOffersInstall();
    const first = show();
    expect(hint()).toBeNull();
    first.unmount();

    onIphone();
    show();
    expect(hint()).toBeNull();
    // Looking is free: a hint that only waits writes nothing to the browser.
    expect(localStorage.length).toBe(0);
  });

  it("shows once the app marks a moment of value", () => {
    browserOffersInstall();
    show();
    expect(hint()).toBeNull();

    act(() => {
      markInstallValue(APP);
    });

    expect(hint()).toBeVisible();
    expect(screen.getByRole("heading", { name: TITLE })).toBeVisible();
    expect(screen.getByText(BENEFIT)).toBeVisible();
  });

  it("is there on the next load after the moment of value", () => {
    markInstallValue(APP);
    browserOffersInstall();
    show();
    expect(hint()).toBeVisible();
  });

  it("keeps each app's moment to itself", () => {
    markInstallValue("taxi");
    browserOffersInstall();
    show();
    expect(hint()).toBeNull();
  });

  it("has a neutral sentence when the app gives none", () => {
    markInstallValue(APP);
    browserOffersInstall();
    render(<InstallHint appId={APP} title={TITLE} />);
    expect(
      screen.getByText(
        "Add this app to your home screen to open it in one tap."
      )
    ).toBeVisible();
  });
});

describe("the third-visit rule", () => {
  it("shows from the third visit, with no moment marked", () => {
    browserOffersInstall();
    const first = show(3);
    expect(hint()).toBeNull();
    first.unmount();

    vi.setSystemTime(START + DAY);
    const second = show(3);
    expect(hint()).toBeNull();
    second.unmount();

    vi.setSystemTime(START + 2 * DAY);
    show(3);
    expect(hint()).toBeVisible();
  });

  it("does not count reloads within the half hour as new visits", () => {
    browserOffersInstall();
    show(3).unmount();
    vi.setSystemTime(START + 5 * MINUTE);
    show(3).unmount();
    vi.setSystemTime(START + 10 * MINUTE);
    show(3);
    expect(hint()).toBeNull();
  });

  it("counts no visits for a hint that waits for a marked moment", () => {
    browserOffersInstall();
    for (const day of [0, 1, 2, 3]) {
      vi.setSystemTime(START + day * DAY);
      show().unmount();
    }
    show();
    expect(hint()).toBeNull();
  });
});

describe("Not now", () => {
  it("hides the hint, and brings it back after the first snooze", () => {
    markInstallValue(APP);
    browserOffersInstall();
    const first = show();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(hint()).toBeNull();
    first.unmount();

    // A reload at once, and one a moment before the snooze ends: still hidden.
    show().unmount();
    expect(installHintDue(APP, Date.now())).toBe(false);
    vi.setSystemTime(START + INSTALL_FIRST_SNOOZE_DAYS * DAY - 1);
    const early = show();
    expect(hint()).toBeNull();
    early.unmount();

    vi.setSystemTime(START + INSTALL_FIRST_SNOOZE_DAYS * DAY);
    show();
    expect(hint()).toBeVisible();
  });

  it("snoozes longer the second time", () => {
    markInstallValue(APP);
    browserOffersInstall();
    const first = show();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    first.unmount();

    const secondAsk = START + INSTALL_FIRST_SNOOZE_DAYS * DAY;
    vi.setSystemTime(secondAsk);
    const second = show();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(hint()).toBeNull();
    second.unmount();

    // The first snooze's length is no longer enough.
    vi.setSystemTime(secondAsk + INSTALL_FIRST_SNOOZE_DAYS * DAY);
    const early = show();
    expect(hint()).toBeNull();
    early.unmount();

    vi.setSystemTime(secondAsk + INSTALL_REPEAT_SNOOZE_DAYS * DAY - 1);
    const stillEarly = show();
    expect(hint()).toBeNull();
    stillEarly.unmount();

    vi.setSystemTime(secondAsk + INSTALL_REPEAT_SNOOZE_DAYS * DAY);
    show();
    expect(hint()).toBeVisible();
  });

  it("snoozes for 14 days, then 90", () => {
    expect(INSTALL_FIRST_SNOOZE_DAYS).toBe(14);
    expect(INSTALL_REPEAT_SNOOZE_DAYS).toBe(90);
  });
});

describe("an installed app", () => {
  it("shows nothing when the app runs from the home screen", () => {
    standalone(true);
    markInstallValue(APP);
    browserOffersInstall();
    show();
    expect(hint()).toBeNull();
  });

  it("shows nothing on an iPhone that opened it from the Home Screen", () => {
    onIphone();
    Object.defineProperty(navigator, "standalone", {
      configurable: true,
      value: true,
    });
    markInstallValue(APP);
    show();
    expect(hint()).toBeNull();
    Reflect.deleteProperty(navigator, "standalone");
  });

  it("goes away the moment the app is installed", () => {
    markInstallValue(APP);
    browserOffersInstall();
    show();
    expect(hint()).toBeVisible();

    act(() => {
      window.dispatchEvent(new Event("appinstalled"));
    });
    expect(hint()).toBeNull();
  });
});

describe("a browser that refuses storage", () => {
  it("does not crash and shows nothing when reading and writing throw", () => {
    const refuse = () => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    browserOffersInstall();

    expect(() => markInstallValue(APP)).not.toThrow();
    expect(() => show(3)).not.toThrow();
    expect(hint()).toBeNull();
  });

  it("does not crash and shows nothing where there is no storage at all", () => {
    vi.stubGlobal("localStorage", undefined);
    browserOffersInstall();

    expect(() => markInstallValue(APP)).not.toThrow();
    expect(() => show(3)).not.toThrow();
    expect(hint()).toBeNull();
  });

  it("shows nothing when the moment could not be kept", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException(
        "The quota has been exceeded.",
        "QuotaExceededError"
      );
    });
    browserOffersInstall();
    show();
    act(() => {
      markInstallValue(APP);
    });
    expect(hint()).toBeNull();
  });

  it("still hides for this page when Not now could not be kept", () => {
    markInstallValue(APP);
    browserOffersInstall();
    show();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException(
        "The quota has been exceeded.",
        "QuotaExceededError"
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(hint()).toBeNull();
  });
});

describe("Android and desktop Chrome", () => {
  it("opens the browser's own prompt once, however often Install is tapped", () => {
    markInstallValue(APP);
    const prompt = browserOffersInstall();
    show();
    const install = screen.getByRole("button", { name: "Install" });

    // Both taps land before React re-renders.
    act(() => {
      install.click();
      install.click();
    });

    expect(prompt).toHaveBeenCalledTimes(1);
    // The prompt works once, so no button is left that would do nothing.
    expect(hint()).toBeNull();
  });

  it("shows nothing when the browser never offered to install", () => {
    markInstallValue(APP);
    show();
    expect(hint()).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("treats Cancel in the browser's prompt as a Not now", async () => {
    markInstallValue(APP);
    browserOffersInstall("dismissed");
    show();
    fireEvent.click(screen.getByRole("button", { name: "Install" }));

    await vi.waitFor(() => expect(installHintDue(APP, Date.now())).toBe(false));
    // Waiting moves the controlled clock on a little, so the snooze started
    // somewhere between START and now: it is the first, 14-day one.
    const snooze = INSTALL_FIRST_SNOOZE_DAYS * DAY;
    expect(installHintDue(APP, START + snooze - 1)).toBe(false);
    expect(installHintDue(APP, Date.now() + snooze)).toBe(true);
  });

  it("works where the browser has no matchMedia", () => {
    Reflect.deleteProperty(window, "matchMedia");
    markInstallValue(APP);
    browserOffersInstall();
    show();
    expect(hint()).toBeVisible();
  });
});

describe("iPhone and iPad", () => {
  it("shows the two steps and no Install button", () => {
    onIphone();
    markInstallValue(APP);
    show();

    expect(hint()).toBeVisible();
    const steps = screen.getAllByRole("listitem");
    expect(steps).toHaveLength(2);
    expect(steps[0]).toHaveTextContent("Tap Share in your browser.");
    expect(steps[1]).toHaveTextContent("Then tap Add to Home Screen.");
    expect(screen.queryByRole("button", { name: "Install" })).toBeNull();
    expect(screen.getByRole("button", { name: "Not now" })).toBeVisible();
  });
});

describe("an app that offers installing before it is set up", () => {
  function showFromFirstLoad() {
    return render(<InstallHint appId={APP} fromFirstLoad title={TITLE} />);
  }

  it("shows on the first load, with no moment marked and no visit counted", () => {
    browserOffersInstall();
    showFromFirstLoad();
    expect(hint()).toBeVisible();
    expect(localStorage.length).toBe(0);
  });

  it("shows the steps on iPhone on the first load", () => {
    onIphone();
    showFromFirstLoad();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("still snoozes on Not now", () => {
    browserOffersInstall();
    const first = showFromFirstLoad();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(hint()).toBeNull();
    first.unmount();

    vi.setSystemTime(START + INSTALL_FIRST_SNOOZE_DAYS * DAY - 1);
    const early = showFromFirstLoad();
    expect(hint()).toBeNull();
    early.unmount();

    vi.setSystemTime(START + INSTALL_FIRST_SNOOZE_DAYS * DAY);
    showFromFirstLoad();
    expect(hint()).toBeVisible();
  });

  it("still shows nothing once installed, or where storage is refused", () => {
    standalone(true);
    browserOffersInstall();
    const installed = showFromFirstLoad();
    expect(hint()).toBeNull();
    installed.unmount();

    standalone(false);
    vi.stubGlobal("localStorage", undefined);
    showFromFirstLoad();
    expect(hint()).toBeNull();
  });

  it("is not what other apps get: the default still waits", () => {
    browserOffersInstall();
    show();
    expect(hint()).toBeNull();
  });
});

describe("a phone whose clock was wrong at Not now", () => {
  it("does not hide the hint for years once the clock is corrected", () => {
    markInstallValue(APP);
    browserOffersInstall();
    // The phone thinks it is five years from now when Not now is tapped.
    vi.setSystemTime(START + 5 * 365 * DAY);
    const wrong = show();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(hint()).toBeNull();
    wrong.unmount();

    // Still snoozed for as long as the clock stays wrong.
    const stillWrong = show();
    expect(hint()).toBeNull();
    stillWrong.unmount();

    vi.setSystemTime(START);
    show();
    expect(hint()).toBeVisible();
  });
});

describe("Not now in another tab", () => {
  it("hides the hint in this tab too", () => {
    markInstallValue(APP);
    browserOffersInstall();
    show();
    expect(hint()).toBeVisible();

    // What the other tab wrote, and the event the browser sends this one.
    localStorage.setItem(
      installStateKey(APP),
      JSON.stringify({
        dismissals: 1,
        lastVisitAt: null,
        snoozedUntil: START + INSTALL_FIRST_SNOOZE_DAYS * DAY,
        valued: true,
        visits: 0,
      })
    );
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: installStateKey(APP) })
      );
    });

    expect(hint()).toBeNull();
  });
});

describe("where the focus goes when the hint closes", () => {
  function page() {
    return render(
      <>
        <button type="button">Sign out</button>
        <button disabled type="button">
          Switch business
        </button>
        <button type="button">New sale</button>
        <InstallHint appId={APP} title={TITLE} />
        <button type="button">Today</button>
      </>
    );
  }

  it("goes to the control before the hint after Not now", () => {
    markInstallValue(APP);
    browserOffersInstall();
    page();
    const notNow = screen.getByRole("button", { name: "Not now" });
    notNow.focus();

    fireEvent.click(notNow);

    expect(hint()).toBeNull();
    expect(screen.getByRole("button", { name: "New sale" })).toHaveFocus();
  });

  it("goes to the control before the hint after Install", () => {
    markInstallValue(APP);
    browserOffersInstall();
    page();
    const install = screen.getByRole("button", { name: "Install" });
    install.focus();

    fireEvent.click(install);

    expect(hint()).toBeNull();
    expect(screen.getByRole("button", { name: "New sale" })).toHaveFocus();
  });

  it("hands the focus back when another tab's Not now hides the hint", () => {
    markInstallValue(APP);
    browserOffersInstall();
    page();
    const notNow = screen.getByRole("button", { name: "Not now" });
    notNow.focus();

    localStorage.setItem(
      installStateKey(APP),
      JSON.stringify({
        dismissals: 1,
        lastVisitAt: null,
        snoozedUntil: START + INSTALL_FIRST_SNOOZE_DAYS * DAY,
        valued: true,
        visits: 0,
      })
    );
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: installStateKey(APP) })
      );
    });

    expect(hint()).toBeNull();
    expect(screen.getByRole("button", { name: "New sale" })).toHaveFocus();
  });

  it("is left alone when it was somewhere else", () => {
    markInstallValue(APP);
    browserOffersInstall();
    page();
    const today = screen.getByRole("button", { name: "Today" });
    today.focus();

    fireEvent.click(screen.getByRole("button", { name: "Not now" }));

    expect(hint()).toBeNull();
    expect(today).toHaveFocus();
  });

  it("passes over controls that are not displayed or not visible", () => {
    markInstallValue(APP);
    browserOffersInstall();
    render(
      <>
        <button type="button">New sale</button>
        <div style={{ display: "none" }}>
          <button type="button">Inside a closed panel</button>
        </div>
        <button style={{ visibility: "hidden" }} type="button">
          Not visible
        </button>
        <InstallHint appId={APP} title={TITLE} />
      </>
    );
    const notNow = screen.getByRole("button", { name: "Not now" });
    notNow.focus();

    fireEvent.click(notNow);

    expect(screen.getByRole("button", { name: "New sale" })).toHaveFocus();
  });

  it("is not moved to a later control when nothing comes before the hint", () => {
    markInstallValue(APP);
    browserOffersInstall();
    render(
      <>
        <InstallHint appId={APP} title={TITLE} />
        <button type="button">Today</button>
      </>
    );
    const notNow = screen.getByRole("button", { name: "Not now" });
    notNow.focus();

    fireEvent.click(notNow);

    expect(hint()).toBeNull();
    expect(screen.getByRole("button", { name: "Today" })).not.toHaveFocus();
  });
});

describe("never in the way", () => {
  it("is a labelled region in the page, not a dialog, and takes no focus", () => {
    markInstallValue(APP);
    browserOffersInstall();
    show();

    expect(hint()).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(document.body);
    // In the page's flow, so it cannot sit over the app's main button.
    expect(hint()?.className).not.toMatch(OUT_OF_FLOW);
  });

  it("has 44 px controls with a focus outline, and no motion when reduced", () => {
    markInstallValue(APP);
    browserOffersInstall();
    show();

    for (const name of ["Install", "Not now"]) {
      const control = screen.getByRole("button", { name });
      expect(control).toHaveClass("min-h-11", "min-w-11");
      expect(control).toHaveClass("focus-visible:outline-2");
    }
    expect(hint()).toHaveClass("motion-reduce:transition-none");
  });

  it("keeps what it remembers under one key for the app", () => {
    markInstallValue(APP);
    expect(Object.keys(localStorage)).toEqual([installStateKey(APP)]);
    expect(installStateKey(APP)).toBe("pwa-kit.install.bus");
  });
});
