import type { BookingSettings } from "@barrelsgd/api-client";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiError, ORG_ID, PROVIDER_ID, session } from "@/test/studio";

vi.mock("@/lib/report-error", () => ({ reportError: vi.fn() }));
vi.mock("@/lib/session", () => ({
  requireSession: vi.fn(() => Promise.resolve(session)),
}));
vi.mock("@/lib/studio-api", () => ({
  listExternalCalendars: vi.fn(),
  findOrganisation: vi.fn(),
  getCalendarFeedStatus: vi.fn(),
  getSettings: vi.fn(),
  listClosures: vi.fn(),
  listExceptions: vi.fn(),
  listGallery: vi.fn(),
  listMerchantAccounts: vi.fn(),
  listProviderOffers: vi.fn(),
}));
vi.mock("./actions", () => ({
  clearProviderOfferAction: vi.fn(),
  saveProviderOfferAction: vi.fn(),
  addGalleryPhotoAction: vi.fn(),
  createCalendarFeedAction: vi.fn(),
  finishGalleryUploadAction: vi.fn(),
  loadGalleryAction: vi.fn(),
  removeGalleryPhotoAction: vi.fn(),
  reorderGalleryAction: vi.fn(),
  startGalleryUploadAction: vi.fn(),
  reopenClosureAction: vi.fn(),
  saveClosureAction: vi.fn(),
  removeTimeOffAction: vi.fn(),
  rotateCalendarFeedAction: vi.fn(),
  saveHoursAction: vi.fn(),
  saveProfileAction: vi.fn(),
  saveProviderAction: vi.fn(),
  saveServiceAction: vi.fn(),
  saveTimeOffAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  }),
}));

import { reportError } from "@/lib/report-error";
import {
  findOrganisation,
  getSettings,
  listClosures,
  listExceptions,
  listGallery,
  listMerchantAccounts,
  listProviderOffers,
} from "@/lib/studio-api";
import SettingsPage from "./page";

const params = Promise.resolve({ orgSlug: "sea-salt" });
const ADD_SERVICE_FIRST = /add a service first/iu;
const searchParams = Promise.resolve({});
const CHECKOUT_CANCELLED = /The test checkout was cancelled/u;
const STATUS_NOT_SET_UP = /Status: Not set up\./u;
const NO_SERVICES = /No services yet/u;
const NO_PROVIDERS = /No providers yet/u;
const NOT_YET = /Extra hours and menu order/u;
const NO_HOURS = /No providers, so no hours yet/u;
const NO_TIME_OFF = /No time off planned/u;
const TIME_OFF_ROW = /Time off: .*9:00/u;
const TIME_OFF_REASON = /annual leave/u;
const TIME_OFF_ID = "55555555-5555-4555-8555-555555555555";
const SAVE_PROFILE = "Save profile";
const READ_ONLY = /Ask an owner or admin to change them/u;
const NO_PROFILE = /No booking profile yet/u;
const ADD_SERVICE = "Add service";
const HOURS = /09:00 to 17:00/u;
const SALT_ZONE = /Timezone: America\/Barbados/u;

const TTD_LINE = /TTD 150, TTD 25 deposit/u;

const EMPTY: BookingSettings = {
  profile: null,
  services: [],
  providers: [],
  deposits_available: true,
};

const FULL: BookingSettings = {
  profile: {
    id: "x",
    organisation_id: ORG_ID,
    created_at: "",
    updated_at: "",
    public_slug: "sea-salt",
    display_name: "Sea Salt Spa",
    enabled: true,
    timezone: "America/Barbados",
    currency: "XCD",
    slot_step_min: 30,
    lead_time_min: 120,
    horizon_days: 60,
    cancel_cutoff_hours: 24,
    requires_confirmation: false,
  } as never,
  services: [
    {
      id: "44444444-4444-4444-8444-444444444444",
      name: "Massage",
      category: null,
      description: null,
      duration_min: 60,
      buffer_before_min: 0,
      buffer_after_min: 0,
      price_minor: 15_000,
      deposit_minor: 2500,
      active: true,
      sort_order: 0,
    },
  ],
  providers: [
    {
      id: PROVIDER_ID,
      name: "Maya",
      user_id: null,
      active: true,
      sort_order: 0,
      service_ids: ["44444444-4444-4444-8444-444444444444"],
      working_hours: [
        { weekday: 0, start_time: "09:00:00", end_time: "17:00:00" },
      ],
    },
  ],
  deposits_available: true,
};

function role(value: "member" | "admin" | "owner") {
  vi.mocked(findOrganisation).mockResolvedValue({
    id: ORG_ID,
    name: "Sea Salt Spa",
    slug: "sea-salt",
    role: value,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listMerchantAccounts).mockResolvedValue({ data: [] });
  role("admin");
  vi.mocked(listExceptions).mockResolvedValue([]);
  vi.mocked(listClosures).mockResolvedValue([]);
  vi.mocked(listGallery).mockResolvedValue([]);
  vi.mocked(listProviderOffers).mockResolvedValue([]);
});

describe("settings page", () => {
  it("shows the sandbox test checkout notice when the customer returns", async () => {
    vi.mocked(getSettings).mockResolvedValue(EMPTY);
    render(
      await SettingsPage({
        params,
        searchParams: Promise.resolve({ wipay_test: "cancelled" }),
      })
    );
    expect(screen.getByText(CHECKOUT_CANCELLED)).toBeInTheDocument();
  });

  it("shows the WiPay account card to an admin, loaded from the payments API", async () => {
    vi.mocked(getSettings).mockResolvedValue(EMPTY);
    vi.mocked(listMerchantAccounts).mockResolvedValue({ data: [] });
    render(await SettingsPage({ params, searchParams }));
    expect(
      screen.getByRole("heading", { name: "WiPay account" })
    ).toBeInTheDocument();
    expect(screen.getByText(STATUS_NOT_SET_UP)).toBeInTheDocument();
  });

  it("shows every empty section with what to do, for an admin", async () => {
    vi.mocked(getSettings).mockResolvedValue(EMPTY);
    render(await SettingsPage({ params, searchParams }));
    expect(screen.getByText(NO_SERVICES)).toBeInTheDocument();
    expect(screen.getByText(NO_PROVIDERS)).toBeInTheDocument();
    expect(screen.getByText(NOT_YET)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: SAVE_PROFILE })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: ADD_SERVICE })
    ).toBeInTheDocument();
  });

  it("shows the saved timezone and the provider's hours form to an owner", async () => {
    role("owner");
    vi.mocked(getSettings).mockResolvedValue(FULL);
    render(await SettingsPage({ params, searchParams }));
    expect(screen.getByText(SALT_ZONE)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save weekly hours" })
    ).toBeInTheDocument();
  });

  it("keeps the rest of Settings when the gallery cannot be read", async () => {
    role("owner");
    vi.mocked(getSettings).mockResolvedValue(FULL);
    vi.mocked(listGallery).mockRejectedValue(apiError(500));
    render(await SettingsPage({ params, searchParams }));
    expect(screen.getByText("No photographs yet.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save profile" })
    ).toBeInTheDocument();
  });

  it("shows the business's photographs in the Profile section", async () => {
    role("owner");
    vi.mocked(getSettings).mockResolvedValue(FULL);
    vi.mocked(listGallery).mockResolvedValue([
      {
        id: "88888888-8888-4888-8888-888888888888",
        file_id: "99999999-9999-4999-8999-999999999999",
        sort_order: 0,
        created_at: "2026-11-27T00:00:00Z",
      },
    ] as never);
    render(await SettingsPage({ params, searchParams }));
    expect(
      screen.getByRole("button", { name: "Remove photograph 1" })
    ).toBeInTheDocument();
  });

  it("gives a member a read-only view with no forms", async () => {
    role("member");
    vi.mocked(getSettings).mockResolvedValue(FULL);
    render(await SettingsPage({ params, searchParams }));
    expect(screen.getByText(READ_ONLY)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText(HOURS)).toBeInTheDocument();
  });

  it("lists each provider's time off, with the empty state when there is none", async () => {
    vi.mocked(getSettings).mockResolvedValue(FULL);
    vi.mocked(listExceptions).mockResolvedValue([
      {
        id: TIME_OFF_ID,
        provider_id: PROVIDER_ID,
        kind: "time_off",
        // 13:00 UTC is 09:00 in America/Barbados (UTC-4, no daylight saving).
        starts_at: "2026-11-20T13:00:00Z",
        ends_at: "2026-11-20T21:00:00Z",
        reason: "annual leave",
      },
    ]);
    render(await SettingsPage({ params, searchParams }));
    expect(screen.getByText(TIME_OFF_ROW)).toBeInTheDocument();
    expect(screen.getByText(TIME_OFF_REASON)).toBeInTheDocument();
    expect(screen.queryByText(NO_TIME_OFF)).not.toBeInTheDocument();
    expect(listExceptions).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      PROVIDER_ID,
      expect.any(String)
    );
  });

  it("keeps the empty profile state visible for a member", async () => {
    role("member");
    vi.mocked(getSettings).mockResolvedValue(EMPTY);
    render(await SettingsPage({ params, searchParams }));
    // Profile, Payments and Contact each say so: none can be saved yet.
    expect(screen.getAllByText(NO_PROFILE)).toHaveLength(3);
    expect(screen.getByText(NO_SERVICES)).toBeInTheDocument();
  });
});

describe("settings sections", () => {
  it("offers a jump menu to every section, in order", async () => {
    vi.mocked(getSettings).mockResolvedValue(FULL);
    render(await SettingsPage({ params, searchParams }));
    const menu = screen.getByRole("navigation", { name: "Settings sections" });
    const links = within(menu).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "#profile",
      "#hours",
      "#closed-days",
      "#services",
      "#people",
      "#payments",
      "#waitlist",
      "#contact",
      "#calendar",
    ]);
    for (const id of [
      "profile",
      "hours",
      "closed-days",
      "services",
      "people",
      "payments",
      "contact",
      "calendar",
    ]) {
      expect(document.getElementById(id)).toBeInTheDocument();
    }
  });

  it("gives each section its own save button for an owner", async () => {
    role("owner");
    vi.mocked(getSettings).mockResolvedValue(FULL);
    render(await SettingsPage({ params, searchParams }));
    expect(
      screen.getByRole("button", { name: "Save profile" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save contact options" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save payment choice" })
    ).toBeInTheDocument();
  });

  it("says where to add hours when there are no providers", async () => {
    vi.mocked(getSettings).mockResolvedValue({ ...FULL, providers: [] });
    render(await SettingsPage({ params, searchParams }));
    expect(screen.getByText(NO_HOURS)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Add a provider under People" })
    ).toHaveAttribute("href", "#people");
  });

  it("points the payments and contact empty states at the profile", async () => {
    vi.mocked(getSettings).mockResolvedValue(EMPTY);
    render(await SettingsPage({ params, searchParams }));
    expect(
      screen.getAllByRole("link", { name: "Save the business profile first" })
    ).toHaveLength(2);
  });
});

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/u;

describe("closed days", () => {
  const CLOSURE_ID = "66666666-6666-4666-8666-666666666666";
  const FUTURE_START = "2099-12-25";
  const CLOSED_HEADING = { level: 2, name: "Closed days" };

  it("sits after Hours and lists upcoming closures for an owner", async () => {
    role("owner");
    vi.mocked(getSettings).mockResolvedValue(FULL);
    vi.mocked(listClosures).mockResolvedValue([
      {
        id: CLOSURE_ID,
        starts_on: FUTURE_START,
        ends_on: FUTURE_START,
        reason: "Christmas",
        created_at: "2099-01-01T00:00:00Z",
      },
    ]);
    render(await SettingsPage({ params, searchParams }));
    const section = document.getElementById("closed-days");
    expect(section).toBeInTheDocument();
    expect(
      within(section as HTMLElement).getByRole("heading", CLOSED_HEADING)
    ).toBeInTheDocument();
    expect(
      within(section as HTMLElement).getByText("Christmas")
    ).toBeInTheDocument();
    expect(listClosures).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      1000,
      expect.stringMatching(ISO_DAY)
    );
  });

  it("shows the empty state and the add form when nothing is closed", async () => {
    role("admin");
    vi.mocked(getSettings).mockResolvedValue(FULL);
    render(await SettingsPage({ params, searchParams }));
    expect(screen.getByText("No closed days planned.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add closed days" })
    ).toBeInTheDocument();
  });

  it("says so, and offers no form, when the closures cannot be read", async () => {
    role("owner");
    vi.mocked(getSettings).mockResolvedValue(FULL);
    const fault = apiError(500);
    vi.mocked(listClosures).mockRejectedValue(fault);
    render(await SettingsPage({ params, searchParams }));
    expect(
      screen.getByText("Closed days could not be loaded. Try again later.")
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add closed days" })
    ).not.toBeInTheDocument();
    expect(reportError).toHaveBeenCalledWith(fault, "studio");
  });

  it("lets a member read the list with no form", async () => {
    role("member");
    vi.mocked(getSettings).mockResolvedValue(FULL);
    render(await SettingsPage({ params, searchParams }));
    expect(screen.getByText("No closed days planned.")).toBeInTheDocument();
    expect(
      screen.getByText("An owner or admin can add closed days here.")
    ).toBeInTheDocument();
  });
});

describe("service summary currency", () => {
  it("uses the business currency code, not a dollar sign", async () => {
    vi.mocked(getSettings).mockResolvedValue({
      ...FULL,
      profile: { ...FULL.profile, currency: "TTD" } as never,
    });
    render(await SettingsPage({ params, searchParams }));
    expect(screen.getByText(TTD_LINE)).toBeInTheDocument();
  });
});

describe("time off fails soft per provider", () => {
  const SECOND_PROVIDER = "66666666-6666-4666-8666-666666666666";
  const TWO = {
    ...FULL,
    providers: [
      ...FULL.providers,
      {
        id: SECOND_PROVIDER,
        name: "Jo",
        user_id: null,
        active: true,
        sort_order: 1,
        service_ids: [],
        working_hours: [],
      },
    ],
  } as BookingSettings;

  it("blanks only the failing provider's time off and keeps the rest of Settings usable", async () => {
    role("owner");
    vi.mocked(getSettings).mockResolvedValue(TWO);
    const fault = apiError(500);
    vi.mocked(listExceptions).mockImplementation((_token, _org, providerId) => {
      if (providerId === PROVIDER_ID) {
        return Promise.reject(fault);
      }
      return Promise.resolve([
        {
          id: TIME_OFF_ID,
          provider_id: SECOND_PROVIDER,
          kind: "time_off",
          starts_at: "2026-11-20T13:00:00Z",
          ends_at: "2026-11-20T21:00:00Z",
          reason: "annual leave",
        },
      ]);
    });

    render(await SettingsPage({ params, searchParams }));

    // The failing provider's section says so; the other provider's row loads.
    expect(
      screen.getByText("Time off could not be loaded. Try again later.")
    ).toBeInTheDocument();
    expect(screen.getByText(TIME_OFF_REASON)).toBeInTheDocument();
    // Only the failing provider is blanked, and the server fault is reported once.
    expect(
      screen.getAllByText("Time off could not be loaded. Try again later.")
    ).toHaveLength(1);
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(fault, "studio");
    // The rest of Settings still renders and can be saved.
    expect(screen.queryByText(NO_PROVIDERS)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: SAVE_PROFILE })
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "Save weekly hours" })
    ).toHaveLength(2);
  });
});

describe("waitlist switch", () => {
  const LABEL = "Let customers join a waitlist for a fully booked day";

  it("shows the stored flag as on", async () => {
    vi.mocked(getSettings).mockResolvedValue({
      ...FULL,
      waitlist_enabled: true,
    });
    render(await SettingsPage({ params, searchParams }));
    expect(screen.getByRole("checkbox", { name: LABEL })).toBeChecked();
  });

  it("shows the stored flag as off by default", async () => {
    vi.mocked(getSettings).mockResolvedValue({
      ...FULL,
      waitlist_enabled: false,
    });
    render(await SettingsPage({ params, searchParams }));
    expect(screen.getByRole("checkbox", { name: LABEL })).not.toBeChecked();
  });
  it("works with no services: the switch is there and enabled, nothing asks for a service first", async () => {
    vi.mocked(getSettings).mockResolvedValue({
      ...FULL,
      services: [],
      providers: [],
      waitlist_enabled: false,
    });
    render(await SettingsPage({ params, searchParams }));
    const box = screen.getByRole("checkbox", { name: LABEL });
    expect(box).not.toBeChecked();
    expect(box).toBeEnabled();
    const section = document.getElementById("waitlist");
    expect(section).not.toBeNull();
    expect(
      within(section as HTMLElement).queryByText(ADD_SERVICE_FIRST)
    ).not.toBeInTheDocument();
  });
});
