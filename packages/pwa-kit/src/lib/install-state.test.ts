// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dismissInstallHint,
  INSTALL_CLOCK_MARGIN_DAYS,
  INSTALL_FIRST_SNOOZE_DAYS,
  INSTALL_REPEAT_SNOOZE_DAYS,
  INSTALL_VISIT_GAP_MINUTES,
  installHintDue,
  installStateKey,
  markInstallValue,
  recordInstallVisit,
  subscribeInstallState,
} from "./install-state";

const APP = "bus";
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const START = Date.UTC(2026, 11, 5, 12);

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a moment of value", () => {
  it("is not due before one, and due after", () => {
    expect(installHintDue(APP, START)).toBe(false);
    markInstallValue(APP);
    expect(installHintDue(APP, START)).toBe(true);
  });

  it("writes once and tells listeners once, however often it is marked", () => {
    const write = vi.spyOn(Storage.prototype, "setItem");
    const listener = vi.fn();
    const stop = subscribeInstallState(listener);

    markInstallValue(APP);
    markInstallValue(APP);
    markInstallValue(APP);

    expect(write).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
  });

  it("stops telling a listener that unsubscribed", () => {
    const listener = vi.fn();
    subscribeInstallState(listener)();
    markInstallValue(APP);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("visits", () => {
  it("is due from the visit the app asks for", () => {
    recordInstallVisit(APP, START);
    recordInstallVisit(APP, START + DAY);
    expect(installHintDue(APP, START + DAY, 3)).toBe(false);
    recordInstallVisit(APP, START + 2 * DAY);
    expect(installHintDue(APP, START + 2 * DAY, 3)).toBe(true);
    // Visits alone never make a hint due that did not ask for the rule.
    expect(installHintDue(APP, START + 2 * DAY)).toBe(false);
  });

  it("counts openings inside the gap as one visit, and the next after it", () => {
    const gap = INSTALL_VISIT_GAP_MINUTES * MINUTE;
    recordInstallVisit(APP, START);
    recordInstallVisit(APP, START + gap - 1);
    expect(installHintDue(APP, START + gap - 1, 2)).toBe(false);
    recordInstallVisit(APP, START + gap);
    expect(installHintDue(APP, START + gap, 2)).toBe(true);
  });

  it("counts a visit when the phone's clock has gone backwards", () => {
    recordInstallVisit(APP, START);
    recordInstallVisit(APP, START - DAY);
    expect(installHintDue(APP, START - DAY, 2)).toBe(true);
  });
});

describe("Not now", () => {
  it("snoozes for the first length, then for the longer one", () => {
    markInstallValue(APP);

    dismissInstallHint(APP, START);
    const firstEnd = START + INSTALL_FIRST_SNOOZE_DAYS * DAY;
    expect(installHintDue(APP, firstEnd - 1)).toBe(false);
    expect(installHintDue(APP, firstEnd)).toBe(true);

    dismissInstallHint(APP, firstEnd);
    const secondEnd = firstEnd + INSTALL_REPEAT_SNOOZE_DAYS * DAY;
    expect(installHintDue(APP, secondEnd - 1)).toBe(false);
    expect(installHintDue(APP, secondEnd)).toBe(true);

    // A third "Not now" is as long as the second.
    dismissInstallHint(APP, secondEnd);
    const thirdEnd = secondEnd + INSTALL_REPEAT_SNOOZE_DAYS * DAY;
    expect(installHintDue(APP, thirdEnd - 1)).toBe(false);
    expect(installHintDue(APP, thirdEnd)).toBe(true);
  });
});

describe("a wrong clock at Not now", () => {
  const LONGEST = INSTALL_REPEAT_SNOOZE_DAYS * DAY;
  const MARGIN = INSTALL_CLOCK_MARGIN_DAYS * DAY;

  /** Two "Not now"s at the same moment: the second is the 90-day one. */
  function longSnoozeAt(when: number) {
    markInstallValue(APP);
    dismissInstallHint(APP, when);
    dismissInstallHint(APP, when);
  }

  it("clears a snooze set with the clock five years ahead, once it is corrected", () => {
    markInstallValue(APP);
    const farAhead = START + 5 * 365 * DAY;
    dismissInstallHint(APP, farAhead);

    // While the clock stays wrong the snooze holds.
    expect(installHintDue(APP, farAhead + DAY)).toBe(false);
    // Corrected: the snooze would end five years from now, so it is ignored.
    expect(installHintDue(APP, START)).toBe(true);
  });

  it("keeps a 90-day snooze when the clock goes back a few seconds", () => {
    longSnoozeAt(START);
    expect(installHintDue(APP, START - 5 * 1000)).toBe(false);
  });

  it("keeps a 90-day snooze when the clock goes back a day", () => {
    longSnoozeAt(START);
    expect(installHintDue(APP, START - DAY)).toBe(false);
    // And it still ends when it should.
    expect(installHintDue(APP, START + LONGEST - 1)).toBe(false);
    expect(installHintDue(APP, START + LONGEST)).toBe(true);
  });

  it("draws the line at the longest snooze plus the margin, to the millisecond", () => {
    longSnoozeAt(START);
    // Exactly 90 days plus 7 left: kept.
    expect(installHintDue(APP, START - MARGIN)).toBe(false);
    // One millisecond more than that: the clock was wrong, so it is over.
    expect(installHintDue(APP, START - MARGIN - 1)).toBe(true);
  });

  it("allows 7 days of margin", () => {
    expect(INSTALL_CLOCK_MARGIN_DAYS).toBe(7);
  });

  it("holds a snooze set while the clock was behind, for no longer than its length", () => {
    markInstallValue(APP);
    const behind = START - 30 * DAY;
    dismissInstallHint(APP, behind);

    // Corrected to START: the 14 days ended 16 days ago.
    expect(installHintDue(APP, START)).toBe(true);
  });
});

describe("another tab", () => {
  it("tells listeners when this app's record changes there, and only then", () => {
    const listener = vi.fn();
    const stop = subscribeInstallState(listener);

    window.dispatchEvent(
      new StorageEvent("storage", { key: installStateKey(APP) })
    );
    expect(listener).toHaveBeenCalledTimes(1);

    window.dispatchEvent(
      new StorageEvent("storage", { key: "something.else" })
    );
    expect(listener).toHaveBeenCalledTimes(1);

    // The whole store cleared: the key is null.
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
  });
});

describe("what is stored", () => {
  it("holds a yes or no, two counts and two times, and nothing else", () => {
    recordInstallVisit(APP, START);
    markInstallValue(APP);
    dismissInstallHint(APP, START);

    expect(
      JSON.parse(localStorage.getItem(installStateKey(APP)) ?? "")
    ).toEqual({
      dismissals: 1,
      lastVisitAt: START,
      snoozedUntil: START + INSTALL_FIRST_SNOOZE_DAYS * DAY,
      valued: true,
      visits: 1,
    });
  });

  it.each([
    ["text that is not JSON", "{not json"],
    ["a value that is not an object", "7"],
    ["null", "null"],
    [
      "fields of the wrong kind",
      '{"valued":"yes","visits":-2,"dismissals":1.5,"snoozedUntil":"soon"}',
    ],
  ])("treats %s as a browser that has seen nothing", (_name, stored) => {
    localStorage.setItem(installStateKey(APP), stored);
    expect(installHintDue(APP, START, 1)).toBe(false);
    markInstallValue(APP);
    expect(installHintDue(APP, START)).toBe(true);
  });
});

describe("a browser that reads storage but refuses writes", () => {
  it("is never due, even with a moment already kept", () => {
    localStorage.setItem(
      installStateKey(APP),
      JSON.stringify({
        dismissals: 0,
        lastVisitAt: null,
        snoozedUntil: null,
        valued: true,
        visits: 0,
      })
    );
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException(
        "The quota has been exceeded.",
        "QuotaExceededError"
      );
    });

    expect(installHintDue(APP, START)).toBe(false);
  });
});

describe("a browser that refuses storage", () => {
  it("never throws and is never due", () => {
    const refuse = () => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    const listener = vi.fn();
    const stop = subscribeInstallState(listener);

    expect(() => {
      markInstallValue(APP);
      recordInstallVisit(APP, START);
      dismissInstallHint(APP, START);
    }).not.toThrow();
    expect(installHintDue(APP, START, 1)).toBe(false);
    expect(listener).not.toHaveBeenCalled();
    stop();
  });
});
