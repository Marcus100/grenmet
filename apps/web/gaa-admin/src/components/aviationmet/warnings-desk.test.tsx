import { configureApiClient } from "@barrelsgd/api-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { WarningsDesk } from "./warnings-desk";

const RE_1 = /access needed/u;
const RE_2 = /could not be loaded/u;
const RE_3 = /min left|h \d\d min left/u;
const RE_4 = /TGPY thunderstorm/u;
const RE_5 = /another forecaster must check/u;
const RE_6 = /someone else must issue/u;
const RE_7 = /changed after you read it/u;
const RE_8 = /letters, digits/u;
const RE_9 = /Queued, not confirmed sent/u;
const RE_10 = /Failed to send/u;

const BASE = "http://localhost";
const ORG = {
  joined_at: "2026-01-01T00:00:00Z",
  membership_id: "m1",
  organisation: {
    id: "org1",
    kind: "client",
    name: "GMS",
    slug: "gms",
    status: "active",
  },
  role: "member",
  status: "active",
};

function warning(over: Record<string, unknown> = {}) {
  return {
    aerodrome: "TGPY",
    cancel_reason: null,
    cancel_text: null,
    cancelled_at: null,
    cancelled_by: null,
    checked_at: null,
    checked_by: null,
    created_at: "2026-12-10T14:00:00Z",
    drafted_by: "alice",
    gust_kt: null,
    id: "w1",
    issued_at: null,
    issued_by: null,
    kind: "aerodrome",
    observed: false,
    phenomenon: "thunderstorm",
    remarks: null,
    revision: 3,
    runway: null,
    sequence: null,
    status: "draft",
    text: "TGPY AD WRNG 1 VALID 101430/101630 TS",
    transmissions: [],
    trend: "no_change",
    valid_from: "2026-12-10T14:30:00Z",
    valid_to: "2099-12-10T16:30:00Z",
    wind_direction_deg: null,
    wind_speed_kt: null,
    ...over,
  };
}

function page(data: unknown[]) {
  return { count: data.length, data, page: 1, size: 50, total_pages: 1 };
}

let me = "bob";
const server = setupServer(
  http.get("http://localhost/api/v1/organisations/mine", () =>
    HttpResponse.json([ORG])
  ),
  http.get("http://localhost/api/v1/auth/apps/gaa-admin/me", () =>
    HttpResponse.json({
      email: "b@example.test",
      id: me,
      is_superuser: false,
      permission_keys: [],
      username: "bob",
    })
  )
);

beforeAll(() => {
  configureApiClient({ baseURL: BASE });
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderDesk() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <WarningsDesk />
    </QueryClientProvider>
  );
}

describe("WarningsDesk states", () => {
  it("shows loading, then the empty state", async () => {
    server.use(
      http.get("http://localhost/api/v1/aviationmet/org/warnings", () =>
        HttpResponse.json(page([]))
      )
    );
    renderDesk();
    expect(screen.getByRole("status")).toBeTruthy();
    expect(await screen.findByText("No warnings in force")).toBeTruthy();
    expect(screen.getByText("No recent warnings")).toBeTruthy();
  });

  it("explains a 403 in words", async () => {
    server.use(
      http.get("http://localhost/api/v1/aviationmet/org/warnings", () =>
        HttpResponse.json({ detail: "no" }, { status: 403 })
      )
    );
    renderDesk();
    expect(await screen.findByText(RE_1)).toBeTruthy();
  });

  it("shows an error with a retry", async () => {
    server.use(
      http.get("http://localhost/api/v1/aviationmet/org/warnings", () =>
        HttpResponse.json({ detail: "boom" }, { status: 500 })
      )
    );
    renderDesk();
    expect(await screen.findByText(RE_2)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("splits in force from recent and sends the organisation header", async () => {
    let header: string | null = null;
    server.use(
      http.get(
        "http://localhost/api/v1/aviationmet/org/warnings",
        ({ request }) => {
          header = request.headers.get("x-barrels-organisation");
          return HttpResponse.json(
            page([
              warning({ id: "a", status: "issued" }),
              warning({ id: "b", status: "cancelled" }),
            ])
          );
        }
      )
    );
    renderDesk();
    expect(await screen.findByText(RE_3)).toBeTruthy();
    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(header).toBe("org1");
  });
});

describe("WarningsDesk check and issue", () => {
  function open(status: string, extra: Record<string, unknown> = {}) {
    const detail = warning({ status, ...extra });
    server.use(
      http.get("http://localhost/api/v1/aviationmet/org/warnings", () =>
        HttpResponse.json(page([detail]))
      ),
      http.get("http://localhost/api/v1/aviationmet/org/warnings/w1", () =>
        HttpResponse.json(detail)
      )
    );
  }

  it("blocks the drafter from checking and Issue until checked", async () => {
    me = "alice";
    open("draft");
    renderDesk();
    fireEvent.click(await screen.findByText(RE_4));
    const check = await screen.findByRole("button", { name: "Check" });
    expect((check as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(RE_5)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Issue" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  });

  it("blocks the checker from issuing, with the reason", async () => {
    me = "bob";
    open("checked", { checked_at: "2026-12-10T14:10:00Z", checked_by: "bob" });
    renderDesk();
    fireEvent.click(await screen.findByText(RE_4));
    await screen.findByRole("button", { name: "Issue" });
    expect(
      (screen.getByRole("button", { name: "Issue" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    expect(screen.getByText(RE_6)).toBeTruthy();
  });

  it("sends the revision read and shows a 409 in words with a reload", async () => {
    me = "bob";
    open("draft");
    let body: unknown = null;
    server.use(
      http.post(
        "http://localhost/api/v1/aviationmet/org/warnings/w1/check",
        async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ detail: "changed" }, { status: 409 });
        }
      )
    );
    renderDesk();
    fireEvent.click(await screen.findByText(RE_4));
    fireEvent.click(await screen.findByRole("button", { name: "Check" }));
    expect(await screen.findByText(RE_7)).toBeTruthy();
    expect(body).toEqual({ revision: 3 });
    expect(
      screen.getByRole("button", { name: "Reload this warning" })
    ).toBeTruthy();
  });

  it("cancels with a reason and refuses unsafe text", async () => {
    me = "bob";
    open("issued", { issued_by: "bob" });
    let body: unknown = null;
    server.use(
      http.post(
        "http://localhost/api/v1/aviationmet/org/warnings/w1/cancel",
        async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(warning({ status: "cancelled" }));
        }
      )
    );
    renderDesk();
    fireEvent.click(await screen.findByText(RE_4));
    const reason = await screen.findByLabelText("Cancel reason");
    fireEvent.change(reason, { target: { value: "a=b" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel warning" }));
    expect(await screen.findByText(RE_8)).toBeTruthy();
    expect(body).toBeNull();
    fireEvent.change(reason, { target: { value: "Storm moved away." } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel warning" }));
    await waitFor(() => expect(body).toEqual({ reason: "Storm moved away." }));
  });

  it("shows the transmission log in words", async () => {
    me = "bob";
    open("issued", {
      transmissions: [
        {
          action: "issue",
          channel: "aftn",
          detail: null,
          id: "t1",
          result: "queued",
          sent_at: "2026-12-10T14:31:00Z",
        },
        {
          action: "issue",
          channel: "email",
          detail: "no route",
          id: "t2",
          result: "failed",
          sent_at: "2026-12-10T14:31:00Z",
        },
      ],
    });
    renderDesk();
    fireEvent.click(await screen.findByText(RE_4));
    expect(await screen.findByText(RE_9)).toBeTruthy();
    expect(screen.getByText(RE_10)).toBeTruthy();
  });
});
