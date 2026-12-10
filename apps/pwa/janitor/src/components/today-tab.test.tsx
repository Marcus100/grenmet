// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TodayTab } from "@/components/today-tab";
import { JanitorSession, parseLogin } from "@/lib/session";
import {
  countCalls,
  json,
  loginBody,
  ORIGIN,
  routeFetch,
} from "@/test/janitor-fetch";

// The camera needs a phone; the test stands in with a button that "reads" a label.
vi.mock("@barrelsgd/pwa-kit/components/barcode-camera", () => ({
  BarcodeCamera: (props: { onRead: (value: string) => void }) => (
    <button
      onClick={() => props.onRead("https://janitor.example.test/a/label-1")}
      type="button"
    >
      Read the label
    </button>
  ),
}));

const SHIFTS = "GET /api/v1/janitorial/me/shift-assignments";
const VISITS = "GET /api/v1/janitorial/me/visits";
const START = "POST /api/v1/janitorial/me/visits";
const PROBLEMS = "POST /api/v1/janitorial/me/problems";
const COMPLETE = "POST /api/v1/janitorial/me/visits/";
const VISIT_ID = "11111111-2222-4333-8444-555555555555";
const SHIFT_ID = "99999999-2222-4333-8444-555555555555";

const RE_NO_SHIFT = /No shift today/u;
const RE_NOT_ON_SHIFT = /not on your shift now/u;
const RE_NOT_RECOGNISED = /label was not recognised/u;
const RE_TRY_AGAIN = /Try again/u;
const RE_EMAIL = /email/u;

const shift = {
  id: SHIFT_ID,
  workDate: "2026-12-10",
  shiftName: "Morning",
  startsAt: "06:00",
  endsAt: "14:00",
  zoneId: 1,
  zoneName: "Terminal",
  note: null,
  areas: [
    { id: 7, code: "a7", name: "Washroom 1", buildingId: 1 },
    { id: 8, code: "a8", name: "Lobby", buildingId: 1 },
  ],
};

function visit(completedAt: string | null) {
  return {
    id: VISIT_ID,
    areaId: 7,
    areaCode: "a7",
    areaName: "Washroom 1",
    shiftAssignmentId: SHIFT_ID,
    startedAt: "2026-12-10T10:00:00Z",
    completedAt,
  };
}

function session(): JanitorSession {
  const next = new JanitorSession({ origin: ORIGIN, storage: null });
  next.adopt(parseLogin(loginBody({})));
  return next;
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Today tab", () => {
  it("says there is no shift, without sample data", async () => {
    routeFetch({
      [SHIFTS]: () => json(200, []),
      [VISITS]: () => json(200, []),
    });
    render(<TodayTab session={session()} />);
    expect(await screen.findByText(RE_NO_SHIFT)).toBeInTheDocument();
  });

  it("lists the shift with its areas, done and not yet", async () => {
    routeFetch({
      [SHIFTS]: () => json(200, [shift]),
      [VISITS]: () => json(200, [visit("2026-12-10T10:20:00Z")]),
    });
    render(<TodayTab session={session()} />);
    expect(await screen.findByText("Morning")).toBeInTheDocument();
    expect(screen.getByText("06:00 to 14:00 · Terminal")).toBeInTheDocument();
    expect(screen.getByText("Washroom 1")).toBeInTheDocument();
    expect(screen.getByText("Done")).toBeInTheDocument();
    expect(screen.getByText("Not visited yet")).toBeInTheDocument();
  });

  it("shows Try again when the list fails, and loads on retry", async () => {
    let fail = true;
    routeFetch({
      [SHIFTS]: () => (fail ? json(500, { detail: "x" }) : json(200, [])),
      [VISITS]: () => json(200, []),
    });
    render(<TodayTab session={session()} />);
    fireEvent.click(await screen.findByRole("button", { name: RE_TRY_AGAIN }));
    fail = false;
    expect(await screen.findByText(RE_NO_SHIFT)).toBeInTheDocument();
  });

  it("refuses an answer that does not match the schema", async () => {
    routeFetch({
      [SHIFTS]: () => json(200, [{ id: "not-a-uuid" }]),
      [VISITS]: () => json(200, []),
    });
    render(<TodayTab session={session()} />);
    expect(
      await screen.findByRole("button", { name: RE_TRY_AGAIN })
    ).toBeInTheDocument();
    expect(screen.queryByText("Morning")).toBeNull();
  });

  it("records a visit from a scanned label and marks it done once", async () => {
    let started = false;
    let completed = false;
    const spy = routeFetch({
      [SHIFTS]: () => json(200, [shift]),
      [VISITS]: () =>
        json(
          200,
          started ? [visit(completed ? "2026-12-10T10:20:00Z" : null)] : []
        ),
      [START]: async (request) => {
        expect(await request.json()).toEqual({ qrToken: "label-1" });
        started = true;
        return json(201, visit(null));
      },
      [`${COMPLETE}${VISIT_ID}/complete`]: () => {
        completed = true;
        return json(200, visit("2026-12-10T10:20:00Z"));
      },
    });
    render(<TodayTab session={session()} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Scan an area label" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Read the label" }));

    const done = await screen.findByRole("button", {
      name: "Mark Washroom 1 done",
    });
    expect(window.localStorage.getItem("pwa-kit.install.janitor")).toContain(
      "value"
    );
    fireEvent.click(done);
    fireEvent.click(done);
    await waitFor(() => expect(screen.getByText("Done")).toBeInTheDocument());
    expect(countCalls(spy, `${COMPLETE}${VISIT_ID}/complete`)).toBe(1);
  });

  it("says so when the area is not on the shift now, and starts no visit", async () => {
    routeFetch({
      [SHIFTS]: () => json(200, [shift]),
      [VISITS]: () => json(200, []),
      [START]: () => json(403, { detail: "no" }),
    });
    render(<TodayTab session={session()} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Scan an area label" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Read the label" }));
    expect(await screen.findByText(RE_NOT_ON_SHIFT)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Close the camera" })
    ).toBeEnabled();
  });

  it("says when the label is not recognised", async () => {
    routeFetch({
      [SHIFTS]: () => json(200, [shift]),
      [VISITS]: () => json(200, []),
      [START]: () => json(422, { detail: "bad" }),
    });
    render(<TodayTab session={session()} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Scan an area label" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Read the label" }));
    expect(await screen.findByText(RE_NOT_RECOGNISED)).toBeInTheDocument();
  });

  it("reports a problem with a category and words, once", async () => {
    const spy = routeFetch({
      [SHIFTS]: () => json(200, [shift]),
      [VISITS]: () => json(200, []),
      [PROBLEMS]: async (request) => {
        expect(await request.json()).toEqual({
          areaId: 8,
          category: "spill",
          description: "Water on the floor",
        });
        return json(201, {
          id: VISIT_ID,
          areaId: 8,
          areaCode: "a8",
          areaName: "Lobby",
          category: "spill",
          description: "Water on the floor",
          status: "open",
          reportedAt: "2026-12-10T10:00:00Z",
          resolvedAt: null,
          photos: [],
        });
      },
    });
    render(<TodayTab session={session()} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Report a problem" })
    );
    const send = screen.getByRole("button", { name: "Send report" });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Area"), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText("What kind of problem"), {
      target: { value: "spill" },
    });
    fireEvent.change(screen.getByLabelText("What is wrong"), {
      target: { value: "Water on the floor" },
    });
    fireEvent.click(send);
    fireEvent.click(send);
    expect(
      await screen.findByText("Your report was sent to your supervisor.")
    ).toBeInTheDocument();
    expect(countCalls(spy, PROBLEMS)).toBe(1);
  });

  it("keeps the form and says why when a report is refused", async () => {
    routeFetch({
      [SHIFTS]: () => json(200, [shift]),
      [VISITS]: () => json(200, []),
      [PROBLEMS]: () => json(403, { detail: "no" }),
    });
    render(<TodayTab session={session()} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Report a problem" })
    );
    fireEvent.change(screen.getByLabelText("Area"), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText("What kind of problem"), {
      target: { value: "odour" },
    });
    fireEvent.change(screen.getByLabelText("What is wrong"), {
      target: { value: "Smell" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(await screen.findByText(RE_NOT_ON_SHIFT)).toBeInTheDocument();
    expect(screen.getByLabelText("What is wrong")).toHaveValue("Smell");
  });

  it("says to check the report, not the label, when a report is refused as invalid", async () => {
    routeFetch({
      [SHIFTS]: () => json(200, [shift]),
      [VISITS]: () => json(200, []),
      [PROBLEMS]: () => json(422, { detail: "bad" }),
    });
    render(<TodayTab session={session()} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Report a problem" })
    );
    fireEvent.change(screen.getByLabelText("Area"), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText("What kind of problem"), {
      target: { value: "odour" },
    });
    fireEvent.change(screen.getByLabelText("What is wrong"), {
      target: { value: "Smell" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(
      await screen.findByText(
        "The report could not be sent. Check it and try again."
      )
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(RE_NOT_RECOGNISED);
    expect(document.body.textContent).not.toMatch(RE_EMAIL);
  });

  it("uses the open visit, whatever order the API lists two visits for one area", async () => {
    const older = {
      ...visit("2026-12-10T09:00:00Z"),
      id: SHIFT_ID.replace("9999", "8888"),
      startedAt: "2026-12-10T08:00:00Z",
    };
    routeFetch({
      [SHIFTS]: () => json(200, [shift]),
      [VISITS]: () => json(200, [older, visit(null)]),
    });
    render(<TodayTab session={session()} />);
    expect(
      await screen.findByRole("button", { name: "Mark Washroom 1 done" })
    ).toBeInTheDocument();
    expect(screen.queryByText("Done")).toBeNull();
  });
});
