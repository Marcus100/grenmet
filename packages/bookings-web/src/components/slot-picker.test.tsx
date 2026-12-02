import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Outcome } from "../lib/booking-errors";
import { addDays, formatDay, localDay } from "../lib/booking-format";
import type { SlotList } from "../lib/booking-types";
import { SlotPicker } from "./slot-picker";

const TZ = "America/Grenada";
const NETWORK = /We couldn't load times/u;
const NO_TIMES = /No times are open on these dates/u;
const LOADING = /Loading times/u;
// The accessible name holds the visible text ("<day>" and "No times"), so a voice
// user hears what the sighted user sees (WCAG 2.5.3).
const ANY_NOTHING_FREE = /Nothing free on/u;
const noTimesName = (day: string) =>
  new RegExp(`${formatDay(day)}.*No times`, "u");
const NOTHING_FREE = /Nothing free on/u;
const ONE_MINUTE_TO_MIDNIGHT = /11:59/u;

// Dates are built from the real "today" in the studio's timezone, the same
// way the picker finds it, so the suite passes on any day it runs.
const TODAY = localDay(new Date(), TZ);
const TOMORROW = addDays(TODAY, 1);
const IN_THREE = addDays(TODAY, 3);

// Grenada is UTC-4 all year: 16:00Z is 12:00 pm and 20:30Z is 4:30 pm.
const NOON = `${TOMORROW}T16:00:00Z`;
const AFTERNOON = `${TOMORROW}T20:30:00Z`;
const MORNING_LATER = `${IN_THREE}T14:00:00Z`;

type Load = (firstDay: string) => Promise<Outcome<SlotList>>;

const TIMES = { noon: "12:00 pm", afternoon: "4:30 pm", morning: "10:00 am" };

function list(
  slots: { starts_at: string }[],
  timezone = TZ
): Outcome<SlotList> {
  return {
    ok: true,
    data: {
      slots: slots.map((slot) => ({
        ...slot,
        ends_at: slot.starts_at,
      })),
      timezone,
    },
  };
}

function renderPicker(props: Partial<ComponentProps<typeof SlotPicker>> = {}) {
  const load =
    props.load ??
    vi
      .fn<Load>()
      .mockResolvedValue(
        list([
          { starts_at: AFTERNOON },
          { starts_at: NOON },
          { starts_at: MORNING_LATER },
        ])
      );
  const onChange = vi.fn();
  const utils = render(
    <SlotPicker
      load={load}
      onChange={onChange}
      timeZone={TZ}
      value={null}
      {...props}
    />
  );
  return { load, onChange, ...utils };
}

describe("SlotPicker", () => {
  it("loads the 14 days starting from today in the studio's timezone", async () => {
    const { load } = renderPicker();
    await screen.findByRole("radio", { name: formatDay(TOMORROW) });
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(TODAY);
  });

  it("shows a day chip for each day that has open slots, in date order", async () => {
    renderPicker();
    const dayGroup = await screen.findByRole("group", { name: "Day" });
    const days = within(dayGroup).getAllByRole("radio");
    expect(days.map((input) => input.getAttribute("value"))).toEqual([
      TOMORROW,
      IN_THREE,
    ]);
  });

  it("offers only the open times for the chosen day, sorted by time", async () => {
    renderPicker();
    const timeGroup = await screen.findByRole("group", { name: "Time" });
    const times = within(timeGroup).getAllByRole("radio");
    // The API returns open slots only: a slot it leaves out is not offered.
    expect(times.map((input) => input.parentElement?.textContent)).toEqual([
      TIMES.noon,
      TIMES.afternoon,
    ]);
    expect(
      within(timeGroup).queryByRole("radio", { name: TIMES.morning })
    ).toBeNull();
  });

  it("selects the first day with slots by default", async () => {
    renderPicker();
    const dayGroup = await screen.findByRole("group", { name: "Day" });
    expect(
      within(dayGroup).getByRole("radio", { name: formatDay(TOMORROW) })
    ).toBeChecked();
  });

  it("reports the chosen start as a UTC instant when a time is picked", async () => {
    const user = userEvent.setup();
    const { onChange } = renderPicker();
    await user.click(
      await screen.findByRole("radio", { name: TIMES.afternoon })
    );
    expect(onChange).toHaveBeenCalledWith(AFTERNOON);
  });

  it("marks the time the parent holds as selected", async () => {
    renderPicker({ value: NOON });
    expect(
      await screen.findByRole("radio", { name: TIMES.noon })
    ).toBeChecked();
    expect(
      screen.getByRole("radio", { name: TIMES.afternoon })
    ).not.toBeChecked();
  });

  it("moves between times with the arrow keys", async () => {
    const user = userEvent.setup();
    const { onChange } = renderPicker({ value: NOON });
    const noon = await screen.findByRole("radio", { name: TIMES.noon });
    act(() => {
      noon.focus();
    });
    await user.keyboard("{ArrowDown}");
    expect(onChange).toHaveBeenLastCalledWith(AFTERNOON);
  });

  it("clears the chosen time when another day is picked", async () => {
    const user = userEvent.setup();
    const { onChange } = renderPicker({ value: NOON });
    await user.click(
      await screen.findByRole("radio", { name: formatDay(IN_THREE) })
    );
    expect(onChange).toHaveBeenLastCalledWith(null);
    const timeGroup = screen.getByRole("group", { name: "Time" });
    const times = within(timeGroup).getAllByRole("radio");
    expect(times.map((input) => input.parentElement?.textContent)).toEqual([
      TIMES.morning,
    ]);
  });

  it("shows the studio's timezone for the times, not the browser's", async () => {
    // The same instant is 12:00 pm in Grenada and 4:00 pm in UTC.
    renderPicker({
      load: vi.fn<Load>().mockResolvedValue(list([{ starts_at: NOON }], "UTC")),
    });
    expect(
      await screen.findByRole("radio", { name: "4:00 pm" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("radio", { name: TIMES.noon })
    ).not.toBeInTheDocument();
  });

  it("groups a slot under the studio's day, not the UTC day", async () => {
    // 02:00Z on the 3rd is still the 2nd in Grenada (UTC-4).
    const lateNight = `${IN_THREE}T02:00:00Z`;
    renderPicker({
      load: vi.fn<Load>().mockResolvedValue(list([{ starts_at: lateNight }])),
    });
    const dayGroup = await screen.findByRole("group", { name: "Day" });
    expect(
      within(dayGroup).getByRole("radio", {
        name: formatDay(addDays(IN_THREE, -1)),
      })
    ).toBeInTheDocument();
    expect(
      within(dayGroup).queryByRole("radio", { name: formatDay(IN_THREE) })
    ).toBeNull();
  });

  it("says no times are open when the window has no slots", async () => {
    renderPicker({ load: vi.fn<Load>().mockResolvedValue(list([])) });
    expect(await screen.findByText(NO_TIMES)).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Day" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Time" })).toBeNull();
  });

  it("shows a loading message while the window loads", async () => {
    let finish: (value: Outcome<SlotList>) => void = () => undefined;
    const pending = new Promise<Outcome<SlotList>>((resolve) => {
      finish = resolve;
    });
    renderPicker({ load: vi.fn<Load>().mockReturnValue(pending) });
    expect(screen.getByText(LOADING)).toBeInTheDocument();
    expect(screen.getByText(LOADING).closest("[aria-busy]")).toHaveAttribute(
      "aria-busy",
      "true"
    );
    act(() => {
      finish(list([{ starts_at: NOON }]));
    });
    await screen.findByRole("radio", { name: TIMES.noon });
    expect(screen.queryByText(LOADING)).toBeNull();
  });

  it("shows the API's message on a failed load and retries the same window", async () => {
    const user = userEvent.setup();
    const load = vi
      .fn<Load>()
      .mockResolvedValueOnce({
        ok: false,
        code: "unavailable",
        message: "Times are closed today.",
      })
      .mockResolvedValueOnce(list([{ starts_at: NOON }]));
    renderPicker({ load });
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Times are closed today.")).toBeVisible();

    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    await screen.findByRole("radio", { name: TIMES.noon });
    expect(load).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenLastCalledWith(TODAY);
  });

  it("shows the connection message when the request itself fails", async () => {
    renderPicker({
      load: vi.fn<Load>().mockRejectedValue(new Error("offline")),
    });
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(NETWORK)).toBeVisible();
  });

  it("moves the window forward and back by the window length", async () => {
    const user = userEvent.setup();
    const { load, onChange } = renderPicker();
    const earlier = screen.getByRole("button", { name: "Earlier dates" });
    // Already at today: no earlier window than the one that starts today.
    expect(earlier).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Later dates" }));
    await waitFor(() =>
      expect(load).toHaveBeenLastCalledWith(addDays(TODAY, 14))
    );
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole("button", { name: "Earlier dates" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Earlier dates" }));
    await waitFor(() => expect(load).toHaveBeenLastCalledWith(TODAY));
    expect(
      screen.getByRole("button", { name: "Earlier dates" })
    ).toBeDisabled();
  });

  it("keeps Earlier, the range and Later in one row, in reading order", async () => {
    renderPicker();
    await screen.findByRole("radio", { name: formatDay(TOMORROW) });
    const earlier = screen.getByRole("button", { name: "Earlier dates" });
    const later = screen.getByRole("button", { name: "Later dates" });
    const nav = earlier.parentElement;
    expect(nav).toHaveClass("slots-nav");
    expect(later.parentElement).toBe(nav);
    // The arrows are decoration: the names stay "Earlier dates" and "Later dates".
    for (const button of [earlier, later]) {
      for (const part of Array.from(button.children)) {
        expect(part).toHaveAttribute("aria-hidden", "true");
      }
    }
    const range = `${formatDay(TODAY)} to ${formatDay(addDays(TODAY, 13))}`;
    expect(Array.from(nav?.children ?? []).map((el) => el.textContent)).toEqual(
      [earlier.textContent, range, later.textContent]
    );
  });

  it("labels the window with its first and last day", async () => {
    renderPicker();
    await screen.findByRole("radio", { name: formatDay(TOMORROW) });
    const label = `${formatDay(TODAY)} to ${formatDay(addDays(TODAY, 13))}`;
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it("reloads the same window when reloadKey changes and drops a time that was taken", async () => {
    const load = vi
      .fn<Load>()
      .mockResolvedValueOnce(
        list([{ starts_at: NOON }, { starts_at: AFTERNOON }])
      )
      .mockResolvedValueOnce(list([{ starts_at: AFTERNOON }]));
    const { onChange, rerender } = renderPicker({ load, value: NOON });
    await screen.findByRole("radio", { name: TIMES.noon });

    rerender(
      <SlotPicker
        load={load}
        onChange={onChange}
        reloadKey={1}
        timeZone={TZ}
        value={NOON}
      />
    );
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(load).toHaveBeenLastCalledWith(TODAY);
    // The slot the visitor held is gone after the reload, so the choice clears.
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(null));
  });
});

describe("SlotPicker waitlist hook", () => {
  it("offers the no-times panel for the day the visitor linked when it has no free times", async () => {
    const load = vi.fn<Load>().mockResolvedValue(list([{ starts_at: NOON }]));
    render(
      <SlotPicker
        initialDay={IN_THREE}
        load={load}
        onChange={vi.fn()}
        renderNoTimes={(day) => <p>Nothing free on {day}</p>}
        timeZone={TZ}
        value={null}
      />
    );
    expect(
      await screen.findByText(`Nothing free on ${IN_THREE}`)
    ).toBeInTheDocument();
  });

  it("does not offer it for a day that has times", async () => {
    const load = vi.fn<Load>().mockResolvedValue(list([{ starts_at: NOON }]));
    render(
      <SlotPicker
        initialDay={TOMORROW}
        load={load}
        onChange={vi.fn()}
        renderNoTimes={(day) => <p>Nothing free on {day}</p>}
        timeZone={TZ}
        value={null}
      />
    );
    await screen.findByText(TIMES.noon);
    expect(screen.queryByText(NOTHING_FREE)).not.toBeInTheDocument();
  });
});

describe("SlotPicker with the waitlist on", () => {
  it("lists every day of the window; a day with no free time reads No times", async () => {
    const load = vi.fn<Load>().mockResolvedValue(list([{ starts_at: NOON }]));
    render(
      <SlotPicker
        load={load}
        onChange={vi.fn()}
        renderNoTimes={(day) => <p>Nothing free on {day}</p>}
        showFullDays
        timeZone={TZ}
        value={null}
      />
    );
    expect(
      await screen.findByRole("radio", { name: noTimesName(IN_THREE) })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("radio", { name: formatDay(TOMORROW) })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("radio", { name: noTimesName(TOMORROW) })
    ).not.toBeInTheDocument();
  });

  it("lets the visitor choose a day with no times, which opens the join panel", async () => {
    const user = userEvent.setup();
    const load = vi.fn<Load>().mockResolvedValue(list([{ starts_at: NOON }]));
    render(
      <SlotPicker
        load={load}
        onChange={vi.fn()}
        renderNoTimes={(day) => <p>Nothing free on {day}</p>}
        showFullDays
        timeZone={TZ}
        value={null}
      />
    );
    await user.click(
      await screen.findByRole("radio", { name: noTimesName(IN_THREE) })
    );
    expect(
      await screen.findByText(`Nothing free on ${IN_THREE}`)
    ).toBeInTheDocument();
  });

  it("keeps today's list with the waitlist off: no-times days are not offered", async () => {
    const load = vi.fn<Load>().mockResolvedValue(list([{ starts_at: NOON }]));
    render(
      <SlotPicker load={load} onChange={vi.fn()} timeZone={TZ} value={null} />
    );
    await screen.findByRole("radio", { name: formatDay(TOMORROW) });
    expect(
      screen.queryByRole("radio", { name: noTimesName(IN_THREE) })
    ).not.toBeInTheDocument();
  });
});

describe("SlotPicker: days before today and an empty window", () => {
  const PAST = addDays(TODAY, -2);
  const nothingFree = (day: string) =>
    new RegExp(`Nothing free on ${day}`, "u");

  it("never offers a past day, even when the window starts before today", async () => {
    const user = userEvent.setup();
    const load = vi.fn<Load>().mockResolvedValue(list([{ starts_at: NOON }]));
    render(
      <SlotPicker
        initialDay={IN_THREE}
        load={load}
        onChange={vi.fn()}
        renderNoTimes={(day) => <p>Nothing free on {day}</p>}
        showFullDays
        timeZone={TZ}
        value={null}
      />
    );
    await screen.findByRole("radio", { name: noTimesName(IN_THREE) });
    await user.click(screen.getByRole("button", { name: "Earlier dates" }));
    // Today is not in the window before the click, so its chip shows only once
    // the earlier window has loaded: the negative checks below run on it.
    await screen.findByRole("radio", { name: noTimesName(TODAY) });

    expect(
      screen.queryByRole("radio", {
        name: new RegExp(`${formatDay(PAST)}`, "u"),
      })
    ).not.toBeInTheDocument();
    expect(screen.queryByText(nothingFree(PAST))).not.toBeInTheDocument();
  });

  it("stops Earlier dates at today: the window never starts before today", async () => {
    const user = userEvent.setup();
    const load = vi.fn<Load>().mockResolvedValue(list([{ starts_at: NOON }]));
    render(
      <SlotPicker
        initialDay={IN_THREE}
        load={load}
        onChange={vi.fn()}
        showFullDays
        timeZone={TZ}
        value={null}
      />
    );
    await screen.findByRole("radio", { name: noTimesName(IN_THREE) });
    await user.click(screen.getByRole("button", { name: "Earlier dates" }));
    await screen.findByRole("radio", { name: noTimesName(TODAY) });

    // Three days back would start before today: the window starts today instead.
    expect(
      screen.getByText(
        `${formatDay(TODAY)} to ${formatDay(addDays(TODAY, 13))}`
      )
    ).toBeInTheDocument();
    expect(load).toHaveBeenLastCalledWith(TODAY);
  });

  it("does not show the join panel for a remembered day before today", async () => {
    const load = vi.fn<Load>().mockResolvedValue(list([{ starts_at: NOON }]));
    render(
      <SlotPicker
        initialDay={PAST}
        load={load}
        onChange={vi.fn()}
        renderNoTimes={(day) => <p>Nothing free on {day}</p>}
        showFullDays
        timeZone={TZ}
        value={null}
      />
    );
    await screen.findByRole("radio", { name: formatDay(TOMORROW) });
    expect(screen.queryByText(nothingFree(PAST))).not.toBeInTheDocument();
    expect(screen.queryByText(ANY_NOTHING_FREE)).not.toBeInTheDocument();
  });

  it("checks the first listed day and shows its join panel when nothing is open", async () => {
    const load = vi.fn<Load>().mockResolvedValue(list([]));
    render(
      <SlotPicker
        load={load}
        onChange={vi.fn()}
        renderNoTimes={(day) => <p>Nothing free on {day}</p>}
        showFullDays
        timeZone={TZ}
        value={null}
      />
    );
    const first = await screen.findByRole("radio", {
      name: noTimesName(TODAY),
    });
    expect(first).toBeChecked();
    expect(await screen.findByText(nothingFree(TODAY))).toBeInTheDocument();
  });
});

describe("SlotPicker across the business's midnight", () => {
  // 23:58 on 9 March 2027 in Grenada (UTC-4 all year).
  const BEFORE_MIDNIGHT = new Date("2027-03-10T03:58:00Z");
  const AFTER_MIDNIGHT = new Date("2027-03-10T04:01:00Z");
  const OLD_DAY = "2027-03-09";
  const NEW_DAY = "2027-03-10";
  const nothingFreeOn = (day: string) => `Nothing free on ${day}`;

  afterEach(() => {
    vi.useRealTimers();
  });

  function renderAtMidnight(props: Partial<ComponentProps<typeof SlotPicker>>) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(BEFORE_MIDNIGHT);
    const load = vi.fn<Load>().mockResolvedValue(list([]));
    const onChange = vi.fn();
    const onDayChange = vi.fn();
    render(
      <SlotPicker
        load={load}
        onChange={onChange}
        onDayChange={onDayChange}
        renderNoTimes={(day) => <p>{nothingFreeOn(day)}</p>}
        showFullDays
        timeZone={TZ}
        value={null}
        {...props}
      />
    );
    return { load, onChange, onDayChange };
  }

  it("moves today on at midnight while the page stays open: the past day is no longer offered", async () => {
    const { load } = renderAtMidnight({});
    expect(await screen.findByText(nothingFreeOn(OLD_DAY))).toBeInTheDocument();
    expect(load).toHaveBeenLastCalledWith(OLD_DAY);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3 * 60 * 1000);
    });

    expect(await screen.findByText(nothingFreeOn(NEW_DAY))).toBeInTheDocument();
    expect(load).toHaveBeenLastCalledWith(NEW_DAY);
    expect(
      screen.queryByRole("radio", { name: noTimesName(OLD_DAY) })
    ).not.toBeInTheDocument();
    expect(screen.queryByText(nothingFreeOn(OLD_DAY))).not.toBeInTheDocument();
  });

  it("clears a chosen day that midnight has put in the past", async () => {
    // The visitor's link remembered today's day.
    const { onChange, onDayChange } = renderAtMidnight({ initialDay: OLD_DAY });
    expect(await screen.findByText(nothingFreeOn(OLD_DAY))).toBeInTheDocument();
    expect(onDayChange).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3 * 60 * 1000);
    });

    expect(onDayChange).toHaveBeenLastCalledWith(null);
    expect(onChange).toHaveBeenCalledWith(null);
    expect(await screen.findByText(nothingFreeOn(NEW_DAY))).toBeInTheDocument();
  });

  it("clears a time picked under the default day even when the reload fails", async () => {
    // No day was chosen: 23:59 was picked under the first day shown. The
    // reload after midnight fails, so it cannot clear the time itself.
    const picked = "2027-03-10T03:59:00Z";
    const load = vi
      .fn<Load>()
      .mockResolvedValueOnce(list([{ starts_at: picked }]))
      .mockRejectedValue(new Error("offline"));
    const { onChange, onDayChange } = renderAtMidnight({ load, value: picked });
    expect(
      await screen.findByRole("radio", {
        checked: true,
        name: ONE_MINUTE_TO_MIDNIGHT,
      })
    ).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3 * 60 * 1000);
    });

    expect(await screen.findByText(NETWORK)).toBeInTheDocument();
    expect(onChange).toHaveBeenCalledWith(null);
    expect(onDayChange).not.toHaveBeenCalled();
  });

  it("checks the day again when the tab comes back into view", async () => {
    const { load } = renderAtMidnight({});
    expect(await screen.findByText(nothingFreeOn(OLD_DAY))).toBeInTheDocument();

    // A background tab's timers can be held back: coming back checks at once.
    vi.setSystemTime(AFTER_MIDNIGHT);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(await screen.findByText(nothingFreeOn(NEW_DAY))).toBeInTheDocument();
    expect(load).toHaveBeenLastCalledWith(NEW_DAY);
  });

  it("keeps a later window and the visitor's later day as they are", async () => {
    const later = "2027-03-20";
    const { load, onDayChange } = renderAtMidnight({ initialDay: later });
    expect(await screen.findByText(nothingFreeOn(later))).toBeInTheDocument();
    const calls = load.mock.calls.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3 * 60 * 1000);
    });

    expect(load).toHaveBeenCalledTimes(calls);
    expect(onDayChange).not.toHaveBeenCalled();
    expect(screen.getByText(nothingFreeOn(later))).toBeInTheDocument();
  });
  // Layout shift (#2312): the results block gives up its height while the next
  // window loads, so everything below the picker jumped up and back down.
  describe("results height while loading", () => {
    const realHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetHeight"
    );
    afterEach(() => {
      if (realHeight) {
        Object.defineProperty(
          HTMLElement.prototype,
          "offsetHeight",
          realHeight
        );
      }
    });

    it("holds the previous results height until the next window arrives", async () => {
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
        configurable: true,
        get() {
          return this.classList.contains("slots-results") ? 360 : 0;
        },
      });
      const user = userEvent.setup();
      let release: (outcome: Outcome<SlotList>) => void = () => undefined;
      const load = vi
        .fn<Load>()
        .mockResolvedValueOnce(list([{ starts_at: NOON }]))
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              release = resolve;
            })
        );
      const { container } = renderPicker({ load });
      await screen.findByRole("radio", { name: formatDay(TOMORROW) });
      const results = container.querySelector(".slots-results");
      expect(results).not.toBeNull();
      expect(results).not.toHaveAttribute("style");

      await user.click(screen.getByRole("button", { name: "Later dates" }));
      await screen.findByText(LOADING);
      expect(results).toHaveAttribute("data-loading", "true");
      expect(results).toHaveStyle({ minHeight: "360px" });

      act(() => {
        release(list([{ starts_at: MORNING_LATER }]));
      });
      await waitFor(() =>
        expect(results).not.toHaveStyle({ minHeight: "360px" })
      );
      expect(results).not.toHaveAttribute("data-loading");
    });

    it("keeps the last height of a window with times across an empty one", async () => {
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
        configurable: true,
        get() {
          if (!this.classList.contains("slots-results")) {
            return 0;
          }
          return this.textContent?.includes("No times are open") ? 40 : 360;
        },
      });
      const user = userEvent.setup();
      let release: (outcome: Outcome<SlotList>) => void = () => undefined;
      const load = vi
        .fn<Load>()
        .mockResolvedValueOnce(list([{ starts_at: NOON }]))
        .mockResolvedValueOnce(list([]))
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              release = resolve;
            })
        );
      const { container } = renderPicker({ load });
      await screen.findByRole("radio", { name: formatDay(TOMORROW) });
      await user.click(screen.getByRole("button", { name: "Later dates" }));
      await screen.findByText(NO_TIMES);
      await user.click(screen.getByRole("button", { name: "Earlier dates" }));
      await screen.findByText(LOADING);
      expect(container.querySelector(".slots-results")).toHaveStyle({
        minHeight: "360px",
      });
      act(() => {
        release(list([{ starts_at: NOON }]));
      });
      await screen.findByRole("radio", { name: formatDay(TOMORROW) });
    });

    it("keeps the held height through an error so Retry does not jump", async () => {
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
        configurable: true,
        get() {
          return this.classList.contains("slots-results") ? 360 : 0;
        },
      });
      const user = userEvent.setup();
      const load = vi
        .fn<Load>()
        .mockResolvedValueOnce(list([{ starts_at: NOON }]))
        .mockResolvedValueOnce({
          ok: false,
          code: "unavailable",
          message: "Nope",
        });
      const { container } = renderPicker({ load });
      await screen.findByRole("radio", { name: formatDay(TOMORROW) });
      await user.click(screen.getByRole("button", { name: "Later dates" }));
      await screen.findByRole("alert");
      expect(container.querySelector(".slots-results")).toHaveStyle({
        minHeight: "360px",
      });
    });

    it("measures again when the window is resized", async () => {
      let height = 360;
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
        configurable: true,
        get() {
          return this.classList.contains("slots-results") ? height : 0;
        },
      });
      const user = userEvent.setup();
      const load = vi
        .fn<Load>()
        .mockResolvedValueOnce(list([{ starts_at: NOON }]))
        .mockReturnValueOnce(new Promise(() => undefined));
      const { container } = renderPicker({ load });
      await screen.findByRole("radio", { name: formatDay(TOMORROW) });
      height = 500;
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
      await user.click(screen.getByRole("button", { name: "Later dates" }));
      await screen.findByText(LOADING);
      expect(container.querySelector(".slots-results")).toHaveStyle({
        minHeight: "500px",
      });
    });

    it("marks the first load so the stylesheet can reserve room for it", () => {
      const load = vi.fn<Load>().mockReturnValue(new Promise(() => undefined));
      const { container } = renderPicker({ load });
      expect(container.querySelector(".slots-results")).toHaveAttribute(
        "data-loading",
        "true"
      );
    });
  });
});
