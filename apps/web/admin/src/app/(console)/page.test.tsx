import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const status = vi.hoisted(() => ({
  probeApi: vi.fn(),
}));
const api = vi.hoisted(() => ({ listOrganisations: vi.fn() }));
const gate = vi.hoisted(() => ({ requireGate: vi.fn() }));

vi.mock("@/lib/api", () => api);
vi.mock("@/lib/staff-gate", () => gate);
vi.mock("@/lib/auth-config", () => ({
  getAuthConfig: () => ({ authApiBaseUrl: "http://api", authApiPrefix: "/v1" }),
}));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_RELEASE: "v-test" } }));
vi.mock("@/lib/status", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/status")>()),
  probeApi: status.probeApi,
}));

const { default: OverviewPage } = await import("./page");

const holder = (...keys: string[]) => ({
  status: "staff",
  accessToken: "tok",
  email: "me@barrels.gd",
  isSuperuser: false,
  keys: ["app.barrels-admin.access", ...keys],
  name: "Me",
});

describe("overview page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    status.probeApi.mockResolvedValue({ ok: true, status: 200 });
    api.listOrganisations.mockResolvedValue({ count: 3 });
  });

  it("shows no health card and makes no health request without the key", async () => {
    gate.requireGate.mockResolvedValue(holder("user.read.all"));
    render(await OverviewPage());
    expect(status.probeApi).not.toHaveBeenCalled();
    expect(api.listOrganisations).not.toHaveBeenCalled();
    expect(screen.queryByText("Background worker")).toBeNull();
    expect(screen.queryByText("Organisations")).toBeNull();
    expect(screen.getByText("People")).toBeTruthy();
  });

  it("shows the health cards to a holder of platform.health.read", async () => {
    gate.requireGate.mockResolvedValue(holder("platform.health.read"));
    render(await OverviewPage());
    expect(status.probeApi).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Background worker")).toBeTruthy();
    expect(api.listOrganisations).not.toHaveBeenCalled();
  });

  it("shows everything to a superuser", async () => {
    gate.requireGate.mockResolvedValue({
      ...holder(),
      isSuperuser: true,
      keys: [],
    });
    render(await OverviewPage());
    expect(status.probeApi).toHaveBeenCalledTimes(2);
    expect(api.listOrganisations).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Background worker")).toBeTruthy();
  });
});
