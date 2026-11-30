import type { MembershipRole } from "@barrelsgd/api-client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiError, ORG_ID, PROVIDER_ID, session } from "@/test/studio";

const reportError = vi.hoisted(() => vi.fn());
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock("@/lib/report-error", () => ({ reportError }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/session", () => ({ getSession: vi.fn() }));
vi.mock("@/lib/studio-api", () => ({
  addGalleryPhoto: vi.fn(),
  completeLogoUpload: vi.fn(),
  createCoverUpload: vi.fn(),
  createGalleryUpload: vi.fn(),
  listGallery: vi.fn(),
  removeGalleryPhoto: vi.fn(),
  reorderGallery: vi.fn(),
  createLogoUpload: vi.fn(),
  createClosure: vi.fn(),
  createException: vi.fn(),
  createProvider: vi.fn(),
  clearProviderOffer: vi.fn(),
  createService: vi.fn(),
  deleteClosure: vi.fn(),
  deleteException: vi.fn(),
  findOrganisation: vi.fn(),
  getBusinessTimezone: vi.fn(),
  getProfile: vi.fn(),
  replaceHours: vi.fn(),
  saveProfile: vi.fn(),
  setProviderOffer: vi.fn(),
  updateProvider: vi.fn(),
  updateService: vi.fn(),
}));

import { redirect } from "next/navigation";
import { CONTACT_MESSAGES } from "@/lib/business-contact";
import { getSession } from "@/lib/session";
import {
  addGalleryPhoto,
  clearProviderOffer,
  completeLogoUpload,
  createClosure,
  createCoverUpload,
  createException,
  createGalleryUpload,
  createLogoUpload,
  createProvider,
  createService,
  deleteClosure,
  deleteException,
  findOrganisation,
  getBusinessTimezone,
  getProfile,
  listGallery,
  removeGalleryPhoto,
  reorderGallery,
  replaceHours,
  saveProfile,
  setProviderOffer,
  updateProvider,
  updateService,
} from "@/lib/studio-api";
import {
  addGalleryPhotoAction,
  clearProviderOfferAction,
  finishCoverUploadAction,
  finishGalleryUploadAction,
  finishLogoUploadAction,
  loadGalleryAction,
  removeGalleryPhotoAction,
  removeTimeOffAction,
  reopenClosureAction,
  reorderGalleryAction,
  saveClosureAction,
  saveHoursAction,
  saveProfileAction,
  saveProviderAction,
  saveProviderOfferAction,
  saveServiceAction,
  saveTimeOffAction,
  startCoverUploadAction,
  startGalleryUploadAction,
  startLogoUploadAction,
} from "./actions";

const SLUG = "sea-salt";
const ADMIN_ACCESS = /admin access/u;
const IDLE = { status: "idle" } as const;
const SERVICE_ID = "44444444-4444-4444-8444-444444444444";
const EXCEPTION_ID = "55555555-5555-4555-8555-555555555555";
const CLOSURE_ID = "66666666-6666-4666-8666-666666666666";
const CHRISTMAS = {
  startsOn: "2026-12-25",
  endsOn: "2026-12-25",
  reason: "Christmas",
};
const LEAVE = {
  providerId: PROVIDER_ID,
  startsAt: "2026-11-20T09:00",
  endsAt: "2026-11-20T17:00",
  reason: "Annual leave",
};

function form(values: Record<string, string | string[]>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      data.append(key, item);
    }
  }
  return data;
}

function org(role: MembershipRole) {
  vi.mocked(findOrganisation).mockResolvedValue({
    id: ORG_ID,
    name: "Sea Salt Spa",
    slug: SLUG,
    role,
  });
}

/** A saved profile: what a section keeps when it does not own a field. */
const STORED = {
  public_slug: "sea-salt",
  display_name: "Sea Salt Spa",
  enabled: true,
  timezone: "America/Grenada",
  currency: "XCD",
  slot_step_min: 30,
  lead_time_min: 120,
  horizon_days: 60,
  cancel_cutoff_hours: 24,
  requires_confirmation: true,
  notify_email: "ops@seasalt.example",
  manage_url_template: null,
  contact_phone: "+14734401234",
  contact_whatsapp: "14734405678",
  contact_instagram: "seasaltspa",
  contact_email: "hello@seasalt.example",
  payment_at_booking: "full_price",
  brand_color: "#0b63ee",
  logo_file_id: null,
} as never;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(redirect).mockImplementation((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  });
  vi.mocked(getSession).mockResolvedValue(session);
  vi.mocked(getProfile).mockResolvedValue(null);
  org("admin");
});

const PROFILE = {
  displayName: "Sea Salt Spa",
  publicSlug: "Sea-Salt",
  timezone: "America/Grenada",
  currency: "xcd",
  slotStepMin: "30",
  leadTimeMin: "120",
  horizonDays: "60",
  cancelCutoffHours: "24",
  notifyEmail: "",
  manageUrlTemplate: "",
  enabled: "on",
};

const SERVICE = {
  serviceId: "",
  name: "Massage",
  category: "",
  description: "",
  durationMin: "60",
  bufferBeforeMin: "0",
  bufferAfterMin: "10",
  price: "150",
  deposit: "25.50",
  active: "on",
};

describe("shared gates", () => {
  it("sends people without a session to sign in", async () => {
    vi.mocked(getSession).mockResolvedValue(null);
    await expect(
      saveProfileAction(SLUG, IDLE, form(PROFILE))
    ).rejects.toMatchObject({
      message: "NEXT_REDIRECT /signin?returnTo=%2Fstudio%2Fsea-salt%2Fsettings",
    });
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it("refuses a member before any save, for every action", async () => {
    org("member");
    const results = [
      await saveProfileAction(SLUG, IDLE, form(PROFILE)),
      await saveServiceAction(SLUG, IDLE, form(SERVICE)),
      await saveProviderAction(SLUG, IDLE, form({ name: "Maya" })),
      await saveHoursAction(SLUG, IDLE, form({ providerId: PROVIDER_ID })),
    ];
    for (const result of results) {
      expect(result).toMatchObject({ status: "error", kind: "forbidden" });
    }
    expect(saveProfile).not.toHaveBeenCalled();
    expect(createService).not.toHaveBeenCalled();
    expect(createProvider).not.toHaveBeenCalled();
    expect(replaceHours).not.toHaveBeenCalled();
  });

  it("does not find a business that is not in the person's list", async () => {
    vi.mocked(findOrganisation).mockResolvedValue(null);
    expect(await saveProfileAction(SLUG, IDLE, form(PROFILE))).toMatchObject({
      kind: "not_found",
    });
    expect(await saveProfileAction("../x", IDLE, form(PROFILE))).toMatchObject({
      kind: "not_found",
    });
    expect(saveProfile).not.toHaveBeenCalled();
  });
});

describe("profile", () => {
  it("saves the whole profile for the resolved organisation", async () => {
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    const result = await saveProfileAction(SLUG, IDLE, form(PROFILE));
    expect(result).toMatchObject({ status: "success" });
    expect(saveProfile).toHaveBeenCalledWith("tok", ORG_ID, {
      public_slug: "sea-salt",
      display_name: "Sea Salt Spa",
      enabled: true,
      timezone: "America/Grenada",
      currency: "XCD",
      slot_step_min: 30,
      lead_time_min: 120,
      horizon_days: 60,
      cancel_cutoff_hours: 24,
      requires_confirmation: false,
      payment_at_booking: "deposit",
      notify_email: null,
      manage_url_template: null,
      contact_phone: null,
      contact_whatsapp: null,
      contact_instagram: null,
      contact_email: null,
      about: null,
      brand_color: null,
      logo_file_id: null,
      cover_file_id: null,
      business_type: null,
      listed: false,
      category: null,
      short_description: null,
      city: null,
    });
    expect(revalidatePath).toHaveBeenCalledWith(`/studio/${SLUG}/settings`);
  });

  it("saves the home page listing switch and its text, blank as null", async () => {
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({
        ...PROFILE,
        listed: "on",
        category: " Hair ",
        shortDescription: "Cuts and colour",
        city: "  ",
      })
    );
    expect(result).toMatchObject({ status: "success" });
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        listed: true,
        category: "Hair",
        short_description: "Cuts and colour",
        city: null,
      })
    );
  });

  it("keeps the business off the home page unless the switch is on", async () => {
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(SLUG, IDLE, form({ ...PROFILE, listed: "" }));
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ listed: false })
    );
  });

  it("saves the payment choice in the payments section and treats anything else as deposit", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "payments", paymentAtBooking: "full_price" })
    );
    expect(result).toMatchObject({
      status: "success",
      message: "Payment choice saved.",
    });
    expect(saveProfile).toHaveBeenLastCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ payment_at_booking: "full_price" })
    );
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "payments", paymentAtBooking: "everything" })
    );
    expect(saveProfile).toHaveBeenLastCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ payment_at_booking: "deposit" })
    );
  });

  it("keeps the stored profile when the payments section saves", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "payments", paymentAtBooking: "deposit" })
    );
    expect(saveProfile).toHaveBeenCalledWith("tok", ORG_ID, {
      public_slug: "sea-salt",
      display_name: "Sea Salt Spa",
      enabled: true,
      timezone: "America/Grenada",
      currency: "XCD",
      slot_step_min: 30,
      lead_time_min: 120,
      horizon_days: 60,
      cancel_cutoff_hours: 24,
      requires_confirmation: true,
      notify_email: "ops@seasalt.example",
      manage_url_template: null,
      contact_phone: "+14734401234",
      contact_whatsapp: "14734405678",
      contact_instagram: "seasaltspa",
      contact_email: "hello@seasalt.example",
      payment_at_booking: "deposit",
      brand_color: "#0b63ee",
      logo_file_id: null,
    });
  });

  it("sends every writable stored key to the API from each section, including keys this build does not list", async () => {
    const READ_ONLY = ["id", "organisation_id", "created_at", "updated_at"];
    // Keys a later profile release adds (listing, category, city...) are stored too.
    const stored: Record<string, unknown> = {
      ...(STORED as Record<string, unknown>),
      id: "66666666-6666-4666-8666-666666666666",
      organisation_id: ORG_ID,
      created_at: "2026-11-01T00:00:00Z",
      updated_at: "2026-11-02T00:00:00Z",
      listed: true,
      category: "spa",
      short_description: "Hands and feet",
      city: "St George's",
    };
    vi.mocked(getProfile).mockResolvedValue(stored as never);
    vi.mocked(saveProfile).mockResolvedValue({} as never);

    const writable = Object.entries(stored).filter(
      ([key]) => !READ_ONLY.includes(key)
    );
    expect(writable.length).toBeGreaterThan(0);

    await saveProfileAction(SLUG, IDLE, form({ section: "contact" }));
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "payments", paymentAtBooking: "deposit" })
    );
    const [contactBody, paymentsBody] = vi
      .mocked(saveProfile)
      .mock.calls.map((call) => call[2] as Record<string, unknown>);
    for (const [key, value] of writable) {
      if (key.startsWith("contact_") || key === "payment_at_booking") {
        // Owned by the section that saves them.
        continue;
      }
      expect(contactBody).toHaveProperty(key, value);
      expect(paymentsBody).toHaveProperty(key, value);
    }
    for (const key of READ_ONLY) {
      expect(contactBody).not.toHaveProperty(key);
      expect(paymentsBody).not.toHaveProperty(key);
    }

    // The Profile section owns its form fields (the listing ones included, read
    // from the form); the Profile section keeps the contact options and payment.
    await saveProfileAction(
      SLUG,
      IDLE,
      form({
        ...PROFILE,
        listed: "on",
        category: "Spa",
        shortDescription: "Hands and feet",
        city: "St George's",
      })
    );
    const profileBody = vi.mocked(saveProfile).mock.calls.at(-1)?.[2] as Record<
      string,
      unknown
    >;
    expect(profileBody).toHaveProperty("listed", true);
    expect(profileBody).toHaveProperty("category", "Spa");
    expect(profileBody).toHaveProperty("short_description", "Hands and feet");
    expect(profileBody).toHaveProperty("city", "St George's");
    expect(profileBody).toHaveProperty("contact_phone", "+14734401234");
    expect(profileBody).toHaveProperty("payment_at_booking", "full_price");
    expect(profileBody).not.toHaveProperty("id");
  });

  it("keeps the stored contact options and payment choice when the profile section saves", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ ...PROFILE, displayName: "Sea Salt" })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        display_name: "Sea Salt",
        contact_phone: "+14734401234",
        contact_email: "hello@seasalt.example",
        payment_at_booking: "full_price",
      })
    );
  });

  it("refuses a contact or payment save before the business has a profile", async () => {
    expect(
      await saveProfileAction(SLUG, IDLE, form({ section: "contact" }))
    ).toMatchObject({ status: "error", kind: "invalid" });
    expect(
      await saveProfileAction(SLUG, IDLE, form({ section: "payments" }))
    ).toMatchObject({ status: "error", kind: "invalid" });
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it("saves the contact options in the contact section, keeping the rest of the profile", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "contact",
        contactPhone: "+1 (473) 440-1234",
        contactWhatsapp: "+1 473 440 5678",
        contactInstagram: "https://www.instagram.com/seasaltspa/",
        contactEmail: " hello@seasalt.example ",
      })
    );
    expect(result).toMatchObject({
      status: "success",
      message: "Contact options saved.",
    });
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        display_name: "Sea Salt Spa",
        payment_at_booking: "full_price",
        contact_phone: "+14734401234",
        contact_whatsapp: "14734405678",
        contact_instagram: "seasaltspa",
        contact_email: "hello@seasalt.example",
      })
    );
  });

  it("clears a contact option that the contact section leaves blank", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(SLUG, IDLE, form({ section: "contact" }));
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        contact_phone: null,
        contact_whatsapp: null,
        contact_instagram: null,
        contact_email: null,
      })
    );
  });

  it("names each wrong contact option without calling the API", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "contact",
        contactPhone: "473 440 1234",
        contactWhatsapp: "call me",
        contactInstagram: "https://facebook.com/seasalt",
        contactEmail: "nope",
      })
    );
    expect(result).toMatchObject({
      status: "error",
      kind: "invalid",
      message: "Check the highlighted contact options.",
      fields: {
        contactPhone: CONTACT_MESSAGES.contactPhone,
        contactWhatsapp: CONTACT_MESSAGES.contactWhatsapp,
        contactInstagram: CONTACT_MESSAGES.contactInstagram,
        contactEmail: CONTACT_MESSAGES.contactEmail,
      },
    });
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it("points at the contact option the API refused", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockRejectedValue(
      apiError(422, {
        detail: "Validation error",
        errors: [
          {
            loc: ["body", "contact_instagram"],
            msg: "Value error, Enter an Instagram handle",
          },
        ],
      })
    );
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "contact", contactInstagram: "seasaltspa" })
    );
    expect(result).toMatchObject({
      status: "error",
      message: "Check the highlighted contact options.",
      fields: { contactInstagram: CONTACT_MESSAGES.contactInstagram },
    });
    expect(reportError).not.toHaveBeenCalled();
  });

  it("refuses bad values without calling the API", async () => {
    for (const bad of [
      { publicSlug: "-x-" },
      { currency: "XC" },
      { slotStepMin: "2" },
      { cancelCutoffHours: "999" },
      { notifyEmail: "nope" },
      { manageUrlTemplate: "http://x/{token}" },
      { displayName: " " },
    ]) {
      expect(
        await saveProfileAction(SLUG, IDLE, form({ ...PROFILE, ...bad }))
      ).toMatchObject({ status: "error", kind: "invalid" });
    }
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it("explains a taken address without alerting Sentry", async () => {
    vi.mocked(saveProfile).mockRejectedValue(
      apiError(409, { detail: "That booking address is already in use" })
    );
    expect(await saveProfileAction(SLUG, IDLE, form(PROFILE))).toMatchObject({
      kind: "conflict",
      message: "That booking address is already in use.",
    });
    expect(reportError).not.toHaveBeenCalled();
  });

  it("reports a server fault and keeps the form usable", async () => {
    const fault = apiError(500);
    vi.mocked(saveProfile).mockRejectedValue(fault);
    expect(await saveProfileAction(SLUG, IDLE, form(PROFILE))).toMatchObject({
      kind: "unavailable",
    });
    expect(reportError).toHaveBeenCalledWith(fault, "studio");
  });
});

describe("brand", () => {
  const LOGO = "6f1c2a3e-1b2c-4d5e-8f90-a1b2c3d4e5f6";

  it("saves a valid colour in lower case with the logo", async () => {
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ ...PROFILE, brandColor: " #0B63EE ", logoFileId: LOGO })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ brand_color: "#0b63ee", logo_file_id: LOGO })
    );
  });

  it("clears the colour and the logo when they are blank", async () => {
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ ...PROFILE, brandColor: "  ", logoFileId: "" })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ brand_color: null, logo_file_id: null })
    );
  });

  it.each(["0b63ee", "#0b63e", "#gggggg", "red"])(
    "refuses %j without calling the API",
    async (brandColor) => {
      const result = await saveProfileAction(
        SLUG,
        IDLE,
        form({ ...PROFILE, brandColor })
      );
      expect(result).toMatchObject({
        status: "error",
        message: "Use a colour like #0b63ee: a # and six hex digits.",
      });
      expect(saveProfile).not.toHaveBeenCalled();
    }
  );

  it("refuses a logo id that is not a UUID", async () => {
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({ ...PROFILE, logoFileId: "../../x" })
    );
    expect(result).toMatchObject({ status: "error" });
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it("shows the API's plain 409 when the logo is not a finished upload", async () => {
    vi.mocked(saveProfile).mockRejectedValue(
      apiError(409, {
        detail: "That logo is not a finished upload for this business",
      })
    );
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({ ...PROFILE, logoFileId: LOGO })
    );
    expect(result).toMatchObject({
      status: "error",
      kind: "conflict",
      message: "That image did not finish uploading for this business.",
    });
  });

  it("refuses a member before any upload is started", async () => {
    org("member");
    const result = await startLogoUploadAction(SLUG, {
      contentType: "image/png",
      sizeBytes: 1000,
    });
    expect(result).toEqual({
      ok: false,
      message: expect.stringMatching(ADMIN_ACCESS),
    });
    expect(createLogoUpload).not.toHaveBeenCalled();
  });

  it("starts a booking-logo upload for the resolved organisation", async () => {
    vi.mocked(createLogoUpload).mockResolvedValue({
      id: LOGO,
      url: "https://storage.test/put",
      headers: { "Content-Type": "image/png" },
      expires_at: "2026-11-22T10:00:00Z",
      max_bytes: 2_097_152,
    } as never);
    const result = await startLogoUploadAction(SLUG, {
      contentType: "image/png",
      sizeBytes: 1000,
    });
    expect(createLogoUpload).toHaveBeenCalledWith("tok", ORG_ID, {
      content_type: "image/png",
      size_bytes: 1000,
    });
    expect(result).toEqual({
      ok: true,
      target: {
        id: LOGO,
        url: "https://storage.test/put",
        headers: { "Content-Type": "image/png" },
      },
    });
  });

  it("refuses a file type or size the logo rules do not allow, before the API", async () => {
    expect(
      await startLogoUploadAction(SLUG, {
        contentType: "image/svg+xml",
        sizeBytes: 10,
      })
    ).toMatchObject({ ok: false });
    expect(
      await startLogoUploadAction(SLUG, {
        contentType: "image/png",
        sizeBytes: 3 * 1024 * 1024,
      })
    ).toMatchObject({ ok: false });
    expect(createLogoUpload).not.toHaveBeenCalled();
  });

  it("shows the API's own words for a refused upload", async () => {
    vi.mocked(createLogoUpload).mockRejectedValue(
      apiError(422, { detail: "Only JPEG, PNG and WebP images are accepted" })
    );
    const result = await startLogoUploadAction(SLUG, {
      contentType: "image/webp",
      sizeBytes: 10,
    });
    expect(result).toEqual({
      ok: false,
      message:
        "Only JPEG, PNG and WebP images are accepted. Choose a different image and try again.",
    });
    expect(reportError).not.toHaveBeenCalled();
  });

  it("confirms a finished upload and returns the stored file id", async () => {
    vi.mocked(completeLogoUpload).mockResolvedValue({ id: LOGO } as never);
    expect(await finishLogoUploadAction(SLUG, LOGO)).toEqual({
      ok: true,
      fileId: LOGO,
    });
    expect(completeLogoUpload).toHaveBeenCalledWith("tok", ORG_ID, LOGO);
  });

  it("reports a fault in the confirm step and keeps the message plain", async () => {
    vi.mocked(completeLogoUpload).mockRejectedValue(apiError(503, {}));
    const result = await finishLogoUploadAction(SLUG, LOGO);
    expect(result).toMatchObject({ ok: false });
    expect(reportError).toHaveBeenCalled();
  });

  it("refuses a malformed upload id before the API", async () => {
    expect(await finishLogoUploadAction(SLUG, "x")).toMatchObject({
      ok: false,
    });
    expect(completeLogoUpload).not.toHaveBeenCalled();
  });
});

describe("services", () => {
  it("creates with money in minor units", async () => {
    vi.mocked(createService).mockResolvedValue({} as never);
    expect(await saveServiceAction(SLUG, IDLE, form(SERVICE))).toMatchObject({
      status: "success",
      message: "Service added.",
    });
    expect(createService).toHaveBeenCalledWith("tok", ORG_ID, {
      name: "Massage",
      category: null,
      description: null,
      duration_min: 60,
      buffer_before_min: 0,
      buffer_after_min: 10,
      price_minor: 15_000,
      price_varies: false,
      deposit_minor: 2550,
      active: true,
      rebook_after_days: null,
      is_add_on: false,
      also_add_on: false,
      add_on_categories: null,
      new_clients_only: false,
      first_visit_lead_days: null,
      first_visit_categories: null,
    });
  });

  it("saves a reminder to book again in days (#2054)", async () => {
    vi.mocked(createService).mockResolvedValue({} as never);
    await saveServiceAction(
      SLUG,
      IDLE,
      form({ ...SERVICE, rebookAfterDays: " 42 " })
    );
    expect(createService).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ rebook_after_days: 42 })
    );
  });

  it.each(["0", "366", "4.5", "six"])(
    "refuses %s reminder days before the API",
    async (days) => {
      expect(
        await saveServiceAction(
          SLUG,
          IDLE,
          form({ ...SERVICE, rebookAfterDays: days })
        )
      ).toMatchObject({
        status: "error",
        message: "Reminder days are a whole number from 1 to 365.",
      });
      expect(createService).not.toHaveBeenCalled();
    }
  );

  it("never saves a reminder on an add-on", async () => {
    vi.mocked(createService).mockResolvedValue({} as never);
    await saveServiceAction(
      SLUG,
      IDLE,
      form({ ...SERVICE, isAddOn: "on", rebookAfterDays: "30" })
    );
    expect(createService).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ is_add_on: true, rebook_after_days: null })
    );
  });

  it("saves a starting price when the box is ticked (#2054)", async () => {
    vi.mocked(createService).mockResolvedValue({} as never);
    await saveServiceAction(
      SLUG,
      IDLE,
      form({ ...SERVICE, priceVaries: "on" })
    );
    expect(createService).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ price_minor: 15_000, price_varies: true })
    );
  });

  it("never saves a starting price on an add-on", async () => {
    vi.mocked(createService).mockResolvedValue({} as never);
    await saveServiceAction(
      SLUG,
      IDLE,
      form({ ...SERVICE, isAddOn: "on", priceVaries: "on" })
    );
    expect(createService).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ is_add_on: true, price_varies: false })
    );
  });

  it("saves an add-on with the categories it follows", async () => {
    vi.mocked(createService).mockResolvedValue({} as never);
    await saveServiceAction(
      SLUG,
      IDLE,
      form({ ...SERVICE, isAddOn: "on", addOnCategory: ["Lashes", " Brows "] })
    );
    expect(createService).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        is_add_on: true,
        add_on_categories: ["Lashes", "Brows"],
      })
    );
  });

  it("offers an add-on with every main service when no category is ticked", async () => {
    vi.mocked(createService).mockResolvedValue({} as never);
    await saveServiceAction(SLUG, IDLE, form({ ...SERVICE, isAddOn: "on" }));
    expect(createService).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ is_add_on: true, add_on_categories: null })
    );
  });

  it("ignores ticked categories on a main service", async () => {
    vi.mocked(createService).mockResolvedValue({} as never);
    await saveServiceAction(
      SLUG,
      IDLE,
      form({ ...SERVICE, addOnCategory: ["Lashes"] })
    );
    expect(createService).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ is_add_on: false, add_on_categories: null })
    );
  });

  it("says plainly that a service with upcoming bookings cannot become an add-on (409)", async () => {
    vi.mocked(updateService).mockRejectedValue(
      apiError(409, {
        detail:
          "This service has upcoming bookings, so it cannot become an add-on yet",
      })
    );
    const result = await saveServiceAction(
      SLUG,
      IDLE,
      form({ ...SERVICE, serviceId: SERVICE_ID, isAddOn: "on" })
    );
    expect(result).toMatchObject({
      status: "error",
      message:
        "This service has upcoming bookings, so it cannot become an add-on yet.",
    });
  });

  it("updates an existing service by id", async () => {
    vi.mocked(updateService).mockResolvedValue({} as never);
    await saveServiceAction(
      SLUG,
      IDLE,
      form({ ...SERVICE, serviceId: SERVICE_ID, active: [] as string[] })
    );
    expect(updateService).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      SERVICE_ID,
      expect.objectContaining({ active: false })
    );
    expect(createService).not.toHaveBeenCalled();
  });

  it("refuses a deposit above the price and bad amounts", async () => {
    expect(
      await saveServiceAction(SLUG, IDLE, form({ ...SERVICE, deposit: "200" }))
    ).toMatchObject({ message: "The deposit cannot exceed the price." });
    expect(
      await saveServiceAction(SLUG, IDLE, form({ ...SERVICE, price: "1,5" }))
    ).toMatchObject({ kind: "invalid" });
    expect(
      await saveServiceAction(
        SLUG,
        IDLE,
        form({ ...SERVICE, durationMin: "1" })
      )
    ).toMatchObject({ kind: "invalid" });
    expect(createService).not.toHaveBeenCalled();
  });

  it("enforces the API's money limit with its own message", async () => {
    expect(
      await saveServiceAction(
        SLUG,
        IDLE,
        form({ ...SERVICE, price: "1000000.01", deposit: "0" })
      )
    ).toMatchObject({ message: "Prices and deposits are at most 1,000,000." });
    vi.mocked(createService).mockResolvedValue({} as never);
    expect(
      await saveServiceAction(
        SLUG,
        IDLE,
        form({ ...SERVICE, price: "1000000", deposit: "0" })
      )
    ).toMatchObject({ status: "success" });
  });
});

describe("providers and hours", () => {
  it("creates a provider with only valid service ids", async () => {
    vi.mocked(createProvider).mockResolvedValue({} as never);
    await saveProviderAction(
      SLUG,
      IDLE,
      form({
        providerId: "",
        name: "Maya",
        serviceIds: [SERVICE_ID, "not-an-id"],
        active: "on",
      })
    );
    expect(createProvider).toHaveBeenCalledWith("tok", ORG_ID, {
      name: "Maya",
      active: true,
      service_ids: [SERVICE_ID],
    });
  });

  it("updates a provider", async () => {
    vi.mocked(updateProvider).mockResolvedValue({} as never);
    await saveProviderAction(
      SLUG,
      IDLE,
      form({ providerId: PROVIDER_ID, name: "Maya" })
    );
    expect(updateProvider).toHaveBeenCalledWith("tok", ORG_ID, PROVIDER_ID, {
      name: "Maya",
      active: false,
      service_ids: [],
    });
  });

  it("replaces the week, and a fully empty week is allowed", async () => {
    vi.mocked(replaceHours).mockResolvedValue([]);
    await saveHoursAction(
      SLUG,
      IDLE,
      form({
        providerId: PROVIDER_ID,
        "hours-0-0-start": "09:00",
        "hours-0-0-end": "17:00",
      })
    );
    expect(replaceHours).toHaveBeenCalledWith("tok", ORG_ID, PROVIDER_ID, [
      { weekday: 0, start_time: "09:00", end_time: "17:00" },
    ]);
    await saveHoursAction(SLUG, IDLE, form({ providerId: PROVIDER_ID }));
    expect(replaceHours).toHaveBeenLastCalledWith(
      "tok",
      ORG_ID,
      PROVIDER_ID,
      []
    );
  });

  it("refuses broken hours and a missing provider before the API", async () => {
    expect(
      await saveHoursAction(
        SLUG,
        IDLE,
        form({ providerId: PROVIDER_ID, "hours-0-0-start": "09:00" })
      )
    ).toMatchObject({ kind: "invalid" });
    expect(await saveHoursAction(SLUG, IDLE, form({}))).toMatchObject({
      kind: "invalid",
    });
    expect(replaceHours).not.toHaveBeenCalled();
  });

  it("explains an API overlap refusal", async () => {
    vi.mocked(replaceHours).mockRejectedValue(
      apiError(422, { detail: "Working periods on the same day overlap" })
    );
    expect(
      await saveHoursAction(SLUG, IDLE, form({ providerId: PROVIDER_ID }))
    ).toMatchObject({
      kind: "invalid",
      message: expect.stringContaining("overlap"),
    });
  });
});

describe("time off", () => {
  it("refuses a member before any add or remove", async () => {
    org("member");
    expect(await saveTimeOffAction(SLUG, IDLE, form(LEAVE))).toMatchObject({
      status: "error",
      kind: "forbidden",
    });
    expect(
      await removeTimeOffAction(SLUG, EXCEPTION_ID, IDLE, form({}))
    ).toMatchObject({ status: "error", kind: "forbidden" });
    expect(createException).not.toHaveBeenCalled();
    expect(deleteException).not.toHaveBeenCalled();
  });

  it("sends the typed times as UTC on the business clock", async () => {
    vi.mocked(getBusinessTimezone).mockResolvedValue("America/Grenada");
    vi.mocked(createException).mockResolvedValue({} as never);
    expect(await saveTimeOffAction(SLUG, IDLE, form(LEAVE))).toMatchObject({
      status: "success",
      message: "Time off added.",
    });
    // America/Grenada is UTC-4 all year: 09:00 local is 13:00 UTC.
    expect(createException).toHaveBeenCalledWith("tok", ORG_ID, PROVIDER_ID, {
      kind: "time_off",
      starts_at: "2026-11-20T13:00:00.000Z",
      ends_at: "2026-11-20T21:00:00.000Z",
      reason: "Annual leave",
    });
    expect(revalidatePath).toHaveBeenCalledWith(`/studio/${SLUG}/settings`);
  });

  it("refuses an end that is not after the start, without calling the API", async () => {
    vi.mocked(getBusinessTimezone).mockResolvedValue("America/Grenada");
    const result = await saveTimeOffAction(
      SLUG,
      IDLE,
      form({ ...LEAVE, endsAt: "2026-11-20T09:00" })
    );
    expect(result).toMatchObject({
      status: "error",
      kind: "invalid",
      fields: { endsAt: "The end must be after the start." },
    });
    expect(createException).not.toHaveBeenCalled();
  });

  it("names the missing start and a reason that is too long", async () => {
    vi.mocked(getBusinessTimezone).mockResolvedValue("America/Grenada");
    expect(
      await saveTimeOffAction(SLUG, IDLE, form({ ...LEAVE, startsAt: "" }))
    ).toMatchObject({
      fields: { startsAt: "Enter the start as a date and time." },
    });
    expect(
      await saveTimeOffAction(
        SLUG,
        IDLE,
        form({ ...LEAVE, reason: "x".repeat(201) })
      )
    ).toMatchObject({ status: "error", kind: "invalid" });
    expect(createException).not.toHaveBeenCalled();
  });

  it("maps the API's field errors and keeps the form's own message", async () => {
    vi.mocked(getBusinessTimezone).mockResolvedValue("America/Grenada");
    vi.mocked(createException).mockRejectedValue(
      apiError(422, {
        detail: "Validation error",
        errors: [
          {
            type: "value_error",
            loc: ["body", "ends_at"],
            msg: "Value error, ends_at must be after starts_at",
          },
        ],
      })
    );
    expect(await saveTimeOffAction(SLUG, IDLE, form(LEAVE))).toMatchObject({
      status: "error",
      kind: "invalid",
      fields: { endsAt: "The end must be after the start." },
    });
    expect(reportError).not.toHaveBeenCalled();
  });

  it("reports a server fault from the add", async () => {
    vi.mocked(getBusinessTimezone).mockResolvedValue("America/Grenada");
    const fault = apiError(500);
    vi.mocked(createException).mockRejectedValue(fault);
    expect(await saveTimeOffAction(SLUG, IDLE, form(LEAVE))).toMatchObject({
      status: "error",
      kind: "unavailable",
    });
    expect(reportError).toHaveBeenCalledWith(fault, "studio");
  });

  it("removes one row for the resolved organisation", async () => {
    vi.mocked(deleteException).mockResolvedValue(undefined);
    expect(
      await removeTimeOffAction(SLUG, EXCEPTION_ID, IDLE, form({}))
    ).toMatchObject({ status: "success", message: "Time off removed." });
    expect(deleteException).toHaveBeenCalledWith("tok", ORG_ID, EXCEPTION_ID);
  });

  it("says a row that is already gone no longer exists", async () => {
    vi.mocked(deleteException).mockRejectedValue(
      apiError(404, { detail: "x" })
    );
    expect(
      await removeTimeOffAction(SLUG, EXCEPTION_ID, IDLE, form({}))
    ).toMatchObject({ status: "error", kind: "not_found" });
    expect(reportError).not.toHaveBeenCalled();
  });
});

describe("deposit rule", () => {
  it("saves the rule and keeps every other stored field as it is", async () => {
    vi.mocked(getProfile).mockResolvedValue({
      ...(STORED as object),
      deposit_mode: "none",
      deposit_percent: null,
      deposit_fixed_minor: null,
    } as never);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "deposit",
        depositRequired: "on",
        depositMode: "percent",
        depositPercent: "50",
      })
    );
    expect(result).toMatchObject({
      status: "success",
      message: "Deposit rule saved.",
    });
    expect(saveProfile).toHaveBeenCalledWith("tok", ORG_ID, {
      ...(STORED as object),
      deposit_mode: "percent",
      deposit_percent: 50,
      deposit_fixed_minor: null,
      deposit_min_price_minor: null,
      deposit_non_refundable: false,
    });
  });

  it("saves a changed deposit hold in minutes", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "deposit", depositHoldMinutes: "1440" })
    );
    expect(result).toMatchObject({ status: "success" });
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ deposit_hold_minutes: 1440 })
    );
  });

  it("clears the deposit hold to null when the default is chosen", async () => {
    vi.mocked(getProfile).mockResolvedValue({
      ...(STORED as object),
      deposit_hold_minutes: 120,
    } as never);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "deposit", depositHoldMinutes: "default" })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ deposit_hold_minutes: null })
    );
  });

  it("keeps the stored hold when the field is not sent (unchanged)", async () => {
    vi.mocked(getProfile).mockResolvedValue({
      ...(STORED as object),
      deposit_hold_minutes: 2880,
    } as never);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "deposit", depositMode: "percent", depositPercent: "10" })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ deposit_hold_minutes: 2880 })
    );
  });

  it("refuses a hold outside 1 to 10080 minutes without saving", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    for (const depositHoldMinutes of ["0", "10081", "1.5", "soon"]) {
      const result = await saveProfileAction(
        SLUG,
        IDLE,
        form({ section: "deposit", depositHoldMinutes })
      );
      expect(result).not.toMatchObject({ status: "success" });
    }
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it("shows the API's own refusal of the hold as an error, not a success", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockRejectedValue(
      apiError(422, {
        detail: "Validation error",
        errors: [
          {
            loc: ["body", "deposit_hold_minutes"],
            msg: "Input should be less than or equal to 10080",
          },
        ],
      })
    );
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "deposit", depositHoldMinutes: "1440" })
    );
    expect(result).not.toMatchObject({ status: "success" });
    expect(reportError).not.toHaveBeenCalled();
  });

  it("saves a fixed amount in minor units and keeps the payment choice", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "deposit",
        depositRequired: "on",
        depositMode: "fixed",
        depositFixed: "25.50",
      })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        deposit_mode: "fixed",
        deposit_percent: null,
        deposit_fixed_minor: 2550,
        payment_at_booking: "full_price",
        contact_phone: "+14734401234",
      })
    );
  });

  it("switches the rule off as none with no amounts when the switch is left off", async () => {
    vi.mocked(getProfile).mockResolvedValue({
      ...(STORED as object),
      deposit_mode: "percent",
      deposit_percent: 50,
    } as never);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "deposit", depositMode: "percent", depositPercent: "50" })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        deposit_mode: "none",
        deposit_percent: null,
        deposit_fixed_minor: null,
      })
    );
  });

  it("refuses a percentage or amount outside the rules without calling the API", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    const percent = await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "deposit",
        depositRequired: "on",
        depositMode: "percent",
        depositPercent: "101",
      })
    );
    expect(percent).toMatchObject({ status: "error", kind: "invalid" });
    const amount = await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "deposit",
        depositRequired: "on",
        depositMode: "fixed",
        depositFixed: "0",
      })
    );
    expect(amount).toMatchObject({ status: "error", kind: "invalid" });
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it("refuses a deposit before the business has a profile", async () => {
    vi.mocked(getProfile).mockResolvedValue(null);
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "deposit",
        depositRequired: "on",
        depositMode: "percent",
        depositPercent: "50",
      })
    );
    expect(result).toMatchObject({
      status: "error",
      message: "Save the business profile first, then set a deposit.",
    });
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it("refuses a member before any deposit is saved", async () => {
    org("member");
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "deposit",
        depositRequired: "on",
        depositMode: "percent",
        depositPercent: "50",
      })
    );
    expect(result).toMatchObject({ status: "error", kind: "forbidden" });
    expect(saveProfile).not.toHaveBeenCalled();
  });
});

describe("deposit options and booking policy", () => {
  const RULE = {
    section: "deposit",
    depositRequired: "on",
    depositMode: "fixed",
    depositFixed: "40",
  };

  it("saves the non-refundable switch and the lowest price that takes a deposit", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({
        ...RULE,
        depositNonRefundable: "on",
        depositMinPrice: "50",
      })
    );
    expect(result).toMatchObject({ status: "success" });
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        deposit_fixed_minor: 4000,
        deposit_non_refundable: true,
        deposit_min_price_minor: 5000,
      })
    );
  });

  it("turns the non-refundable switch off when it is left unticked (the default)", async () => {
    vi.mocked(getProfile).mockResolvedValue({
      ...(STORED as object),
      deposit_non_refundable: true,
    } as never);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(SLUG, IDLE, form(RULE));
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ deposit_non_refundable: false })
    );
  });

  it("clears the minimum when the field is blank and keeps it when the rule is off", async () => {
    vi.mocked(getProfile).mockResolvedValue({
      ...(STORED as object),
      deposit_min_price_minor: 5000,
    } as never);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(SLUG, IDLE, form({ ...RULE, depositMinPrice: "" }));
    expect(saveProfile).toHaveBeenLastCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ deposit_min_price_minor: null })
    );
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "deposit", depositNonRefundable: "on" })
    );
    expect(saveProfile).toHaveBeenLastCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        deposit_mode: "none",
        deposit_min_price_minor: 5000,
        deposit_non_refundable: true,
      })
    );
  });

  it("refuses a bad minimum price without calling the API", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({ ...RULE, depositMinPrice: "0" })
    );
    expect(result).toMatchObject({ status: "error", kind: "invalid" });
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it("switches add-ons on and off, keeping the rest of the profile", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    const on = await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "addons", addOnsEnabled: "on" })
    );
    expect(on).toMatchObject({
      status: "success",
      message: "Add-ons setting saved.",
    });
    expect(saveProfile).toHaveBeenLastCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        add_ons_enabled: true,
        payment_at_booking: "full_price",
      })
    );
    await saveProfileAction(SLUG, IDLE, form({ section: "addons" }));
    expect(saveProfile).toHaveBeenLastCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ add_ons_enabled: false })
    );
  });

  it("saves the booking policy as plain text with its line breaks", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "policy",
        bookingPolicy: "  Late fee: EC$20.\r\n\r\nNo-shows pay in full.  ",
      })
    );
    expect(result).toMatchObject({
      status: "success",
      message: "Booking policy saved.",
    });
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        booking_policy: "Late fee: EC$20.\n\nNo-shows pay in full.",
        payment_at_booking: "full_price",
      })
    );
  });

  it("clears the policy when it is blank, and keeps the deposit rule as stored", async () => {
    vi.mocked(getProfile).mockResolvedValue({
      ...(STORED as object),
      booking_policy: "Old text",
      deposit_mode: "percent",
      deposit_percent: 20,
    } as never);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "policy", bookingPolicy: " " })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        booking_policy: null,
        deposit_mode: "percent",
        deposit_percent: 20,
      })
    );
  });

  it("refuses a policy over 1000 characters and accepts exactly 1000", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    const over = await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "policy", bookingPolicy: "a".repeat(1001) })
    );
    expect(over).toMatchObject({ status: "error", kind: "invalid" });
    expect(saveProfile).not.toHaveBeenCalled();
    const exact = await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "policy", bookingPolicy: "a".repeat(1000) })
    );
    expect(exact).toMatchObject({ status: "success" });
  });

  it("asks for the profile before a policy is saved", async () => {
    vi.mocked(getProfile).mockResolvedValue(null);
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "policy", bookingPolicy: "Text" })
    );
    expect(result).toMatchObject({ status: "error", kind: "invalid" });
    expect(saveProfile).not.toHaveBeenCalled();
  });
});

describe("business type and cover photo", () => {
  const COVER = "7a1c2a3e-1b2c-4d5e-8f90-a1b2c3d4e5f7";

  it("saves the type and the cover photo with the profile", async () => {
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ ...PROFILE, businessType: "home_services", coverFileId: COVER })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        business_type: "home_services",
        cover_file_id: COVER,
      })
    );
  });

  it("clears both when they are blank", async () => {
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ ...PROFILE, businessType: "", coverFileId: "" })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ business_type: null, cover_file_id: null })
    );
  });

  it("refuses an unknown type or a malformed cover id before the API", async () => {
    expect(
      await saveProfileAction(
        SLUG,
        IDLE,
        form({ ...PROFILE, businessType: "spa" })
      )
    ).toMatchObject({ status: "error" });
    expect(
      await saveProfileAction(
        SLUG,
        IDLE,
        form({ ...PROFILE, coverFileId: "nope" })
      )
    ).toMatchObject({ status: "error" });
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it("starts a booking-cover upload with the 5 MB limit", async () => {
    vi.mocked(createCoverUpload).mockResolvedValue({
      id: COVER,
      url: "https://storage.test/put",
      headers: {},
    } as never);
    expect(
      await startCoverUploadAction(SLUG, {
        contentType: "image/jpeg",
        sizeBytes: 4 * 1024 * 1024,
      })
    ).toMatchObject({ ok: true, target: { id: COVER } });
    expect(createCoverUpload).toHaveBeenCalledWith("tok", ORG_ID, {
      content_type: "image/jpeg",
      size_bytes: 4 * 1024 * 1024,
    });
    expect(
      await startCoverUploadAction(SLUG, {
        contentType: "image/jpeg",
        sizeBytes: 6 * 1024 * 1024,
      })
    ).toMatchObject({ ok: false });
    expect(
      await startCoverUploadAction(SLUG, {
        contentType: "image/svg+xml",
        sizeBytes: 10,
      })
    ).toMatchObject({ ok: false });
    expect(createCoverUpload).toHaveBeenCalledTimes(1);
  });

  it("refuses a member before any cover upload starts", async () => {
    org("member");
    expect(
      await startCoverUploadAction(SLUG, {
        contentType: "image/png",
        sizeBytes: 10,
      })
    ).toEqual({ ok: false, message: expect.stringMatching(ADMIN_ACCESS) });
    expect(createCoverUpload).not.toHaveBeenCalled();
  });

  it("words a refused cover photo plainly, naming the cover photo", async () => {
    vi.mocked(createCoverUpload).mockRejectedValue(apiError(503, {}));
    expect(
      await startCoverUploadAction(SLUG, {
        contentType: "image/png",
        sizeBytes: 10,
      })
    ).toEqual({
      ok: false,
      message:
        "Cover photo uploads are not available right now. Save the profile without a new cover photo, or try again later.",
    });
  });

  it("confirms a finished cover upload and refuses a malformed id", async () => {
    vi.mocked(completeLogoUpload).mockResolvedValue({ id: COVER } as never);
    expect(await finishCoverUploadAction(SLUG, COVER)).toEqual({
      ok: true,
      fileId: COVER,
    });
    expect(await finishCoverUploadAction(SLUG, "x")).toMatchObject({
      ok: false,
    });
  });

  it("explains a 409 on save as an upload that did not finish", async () => {
    vi.mocked(saveProfile).mockRejectedValue(
      apiError(409, { detail: "Cover photo must be a finished upload" })
    );
    expect(
      await saveProfileAction(
        SLUG,
        IDLE,
        form({ ...PROFILE, coverFileId: COVER })
      )
    ).toMatchObject({
      kind: "conflict",
      message: "That image did not finish uploading for this business.",
    });
  });

  it("posts the stored cover and type unchanged when another section is saved", async () => {
    vi.mocked(getProfile).mockResolvedValue({
      ...(STORED as object),
      cover_file_id: COVER,
      business_type: "tours",
    } as never);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "contact", contactPhone: "+14734401234" })
    );
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "payments", paymentAtBooking: "deposit" })
    );
    for (const call of vi.mocked(saveProfile).mock.calls) {
      expect(call[2]).toMatchObject({
        cover_file_id: COVER,
        business_type: "tours",
      });
    }
    expect(saveProfile).toHaveBeenCalledTimes(2);
  });

  it("posts null for both when the profile form clears them over a stored value", async () => {
    vi.mocked(getProfile).mockResolvedValue({
      ...(STORED as object),
      cover_file_id: COVER,
      business_type: "tours",
    } as never);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ ...PROFILE, businessType: "", coverFileId: "" })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ cover_file_id: null, business_type: null })
    );
  });
});

describe("booking request hygiene", () => {
  const REQUESTS = {
    section: "requests",
    expiryMode: "hours",
    pendingExpiryHours: "48",
    maxOpenPerCustomer: "4",
  };

  it("saves the window and the limit and keeps every other stored field", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    const result = await saveProfileAction(SLUG, IDLE, form(REQUESTS));
    expect(result).toMatchObject({
      status: "success",
      message: "Booking request settings saved.",
    });
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        pending_expiry_hours: 48,
        max_open_per_customer: 4,
        display_name: "Sea Salt Spa",
      })
    );
  });

  it("sends null for Only at the start time", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ ...REQUESTS, expiryMode: "start", pendingExpiryHours: "" })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ pending_expiry_hours: null })
    );
  });

  it("accepts the bounds and refuses values outside them before any save", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    for (const values of [
      { pendingExpiryHours: "1", maxOpenPerCustomer: "1" },
      { pendingExpiryHours: "168", maxOpenPerCustomer: "20" },
    ]) {
      const ok = await saveProfileAction(
        SLUG,
        IDLE,
        form({ ...REQUESTS, ...values })
      );
      expect(ok).toMatchObject({ status: "success" });
    }
    vi.mocked(saveProfile).mockClear();
    for (const values of [
      { pendingExpiryHours: "0" },
      { pendingExpiryHours: "169" },
      { pendingExpiryHours: "2.5" },
      { pendingExpiryHours: "" },
      { maxOpenPerCustomer: "0" },
      { maxOpenPerCustomer: "21" },
      { maxOpenPerCustomer: "" },
    ]) {
      const bad = await saveProfileAction(
        SLUG,
        IDLE,
        form({ ...REQUESTS, ...values })
      );
      expect(bad).toMatchObject({ status: "error", kind: "invalid" });
    }
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it("keeps both stored values when another section saves", async () => {
    vi.mocked(getProfile).mockResolvedValue({
      ...(STORED as object),
      pending_expiry_hours: null,
      max_open_per_customer: 7,
    } as never);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "policy", bookingPolicy: "No late arrivals." })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        pending_expiry_hours: null,
        max_open_per_customer: 7,
      })
    );
  });

  it("refuses a member before any save", async () => {
    org("member");
    const result = await saveProfileAction(SLUG, IDLE, form(REQUESTS));
    expect(result).toMatchObject({ status: "error", kind: "forbidden" });
    expect(saveProfile).not.toHaveBeenCalled();
  });
});

describe("reminder lead time", () => {
  const REMINDERS = { section: "reminders", reminderLeadHours: "2" };

  it("sends only what the API would otherwise reset, never a payment or contact setting", async () => {
    vi.mocked(getProfile).mockResolvedValue({
      ...(STORED as object),
      deposit_mode: "percent",
      deposit_percent: 20,
      booking_policy: "No late arrivals.",
      max_open_per_customer: 7,
      id: "11111111-1111-4111-8111-111111111111",
      updated_at: "2026-11-30T00:00:00Z",
    } as never);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(SLUG, IDLE, form(REMINDERS));
    // The API keeps every kept field this body leaves out, so a payment
    // setting another admin changed since the read is not written back.
    expect(saveProfile).toHaveBeenCalledWith("tok", ORG_ID, {
      public_slug: "sea-salt",
      display_name: "Sea Salt Spa",
      enabled: true,
      timezone: "America/Grenada",
      currency: "XCD",
      slot_step_min: 30,
      lead_time_min: 120,
      horizon_days: 60,
      cancel_cutoff_hours: 24,
      requires_confirmation: true,
      notify_email: "ops@seasalt.example",
      manage_url_template: null,
      reminder_lead_hours: 2,
    });
  });

  it("saves each choice and keeps the fields the API would reset", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    for (const hours of [2, 12, 24, 48]) {
      const result = await saveProfileAction(
        SLUG,
        IDLE,
        form({ ...REMINDERS, reminderLeadHours: String(hours) })
      );
      expect(result).toMatchObject({
        status: "success",
        message: "Reminder setting saved.",
      });
      expect(saveProfile).toHaveBeenLastCalledWith(
        "tok",
        ORG_ID,
        expect.objectContaining({
          reminder_lead_hours: hours,
          display_name: "Sea Salt Spa",
        })
      );
    }
  });

  it("refuses any other value before any save", async () => {
    vi.mocked(getProfile).mockResolvedValue(STORED);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    for (const value of ["", "0", "6", "36", "72", "24.5", "soon"]) {
      const bad = await saveProfileAction(
        SLUG,
        IDLE,
        form({ ...REMINDERS, reminderLeadHours: value })
      );
      expect(bad).toMatchObject({ status: "error", kind: "invalid" });
    }
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it("keeps the stored lead time when another section saves", async () => {
    vi.mocked(getProfile).mockResolvedValue({
      ...(STORED as object),
      reminder_lead_hours: 48,
    } as never);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "policy", bookingPolicy: "No late arrivals." })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ reminder_lead_hours: 48 })
    );
  });

  it("refuses a member before any save", async () => {
    org("member");
    const result = await saveProfileAction(SLUG, IDLE, form(REMINDERS));
    expect(result).toMatchObject({ status: "error", kind: "forbidden" });
    expect(saveProfile).not.toHaveBeenCalled();
  });
});

describe("deposit collection and instructions", () => {
  beforeEach(() => {
    vi.mocked(getProfile).mockResolvedValue({
      ...(STORED as object),
      deposit_collection: "online",
      deposit_instructions: "Old note",
    } as never);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
  });

  it("saves paid-to-me with trimmed plain-text instructions and keeps the card choice as stored", async () => {
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "payments",
        depositCollection: "business",
        depositInstructions: "  Send it to account 1234.\r\nThen reply.  ",
      })
    );
    expect(result).toMatchObject({ status: "success" });
    const body = vi.mocked(saveProfile).mock.calls[0]?.[2] as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      deposit_collection: "business",
      deposit_instructions: "Send it to account 1234.\nThen reply.",
      payment_at_booking: "full_price",
    });
  });

  it("clears the instructions when the box is blank", async () => {
    await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "payments",
        depositCollection: "business",
        depositInstructions: "   ",
      })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ deposit_instructions: null })
    );
  });

  it("keeps the stored instructions when switching to online, where the box is not on the page", async () => {
    await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "payments",
        depositCollection: "online",
        paymentAtBooking: "deposit",
      })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        deposit_collection: "online",
        deposit_instructions: "Old note",
        payment_at_booking: "deposit",
      })
    );
  });

  it("keeps everything stored when a payments save names neither field", async () => {
    await saveProfileAction(SLUG, IDLE, form({ section: "payments" }));
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        deposit_collection: "online",
        deposit_instructions: "Old note",
        payment_at_booking: "full_price",
      })
    );
  });

  it("ignores an unknown collection value instead of sending it", async () => {
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "payments", depositCollection: "cheque" })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ deposit_collection: "online" })
    );
  });

  it("refuses instructions over 500 characters and accepts exactly 500", async () => {
    const over = await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "payments",
        depositCollection: "business",
        depositInstructions: "a".repeat(501),
      })
    );
    expect(over).toMatchObject({ status: "error", kind: "invalid" });
    expect(saveProfile).not.toHaveBeenCalled();
    const exact = await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "payments",
        depositCollection: "business",
        depositInstructions: "a".repeat(500),
      })
    );
    expect(exact).toMatchObject({ status: "success" });
  });

  it("maps a refusal from the API to plain wording", async () => {
    vi.mocked(saveProfile).mockRejectedValue(
      apiError(403, { detail: "Forbidden" })
    );
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "payments", depositCollection: "business" })
    );
    expect(result).toMatchObject({ status: "error", kind: "forbidden" });
  });

  it("leaves the instructions and collection alone when another section saves", async () => {
    await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "deposit",
        depositRequired: "on",
        depositMode: "percent",
        depositPercent: "20",
      })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        deposit_collection: "online",
        deposit_instructions: "Old note",
      })
    );
  });
});

describe("late fee", () => {
  beforeEach(() => {
    vi.mocked(getProfile).mockResolvedValue({
      ...(STORED as object),
      late_fee_minor: 2000,
      late_grace_min: 15,
    } as never);
    vi.mocked(saveProfile).mockResolvedValue({} as never);
  });

  it("saves the fee in minor units and the grace in minutes with the policy", async () => {
    const result = await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "policy",
        bookingPolicy: "Be kind",
        lateFee: "25.50",
        lateGrace: "10",
      })
    );
    expect(result).toMatchObject({ status: "success" });
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        booking_policy: "Be kind",
        late_fee_minor: 2550,
        late_grace_min: 10,
      })
    );
  });

  it("sends null for a blank or zero fee (no late fee) and 0 for a blank grace", async () => {
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "policy", bookingPolicy: "", lateFee: "", lateGrace: "" })
    );
    expect(saveProfile).toHaveBeenLastCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ late_fee_minor: null, late_grace_min: 0 })
    );
    await saveProfileAction(
      SLUG,
      IDLE,
      form({
        section: "policy",
        bookingPolicy: "",
        lateFee: "0",
        lateGrace: "0",
      })
    );
    expect(saveProfile).toHaveBeenLastCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ late_fee_minor: null, late_grace_min: 0 })
    );
  });

  it("keeps the stored fee and grace when the form does not carry them", async () => {
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "policy", bookingPolicy: "Text" })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ late_fee_minor: 2000, late_grace_min: 15 })
    );
  });

  it("keeps the stored fee when another section saves", async () => {
    await saveProfileAction(
      SLUG,
      IDLE,
      form({ section: "addons", addOnsEnabled: "on" })
    );
    expect(saveProfile).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ late_fee_minor: 2000, late_grace_min: 15 })
    );
  });

  it.each([
    ["abc", "15"],
    ["-5", "15"],
    ["20.555", "15"],
    ["2000000", "15"],
    ["20", "241"],
    ["20", "-1"],
    ["20", "1.5"],
  ])(
    "refuses fee %s with grace %s without calling the API",
    async (fee, grace) => {
      const result = await saveProfileAction(
        SLUG,
        IDLE,
        form({
          section: "policy",
          bookingPolicy: "",
          lateFee: fee,
          lateGrace: grace,
        })
      );
      expect(result).toMatchObject({ status: "error", kind: "invalid" });
      expect(saveProfile).not.toHaveBeenCalled();
    }
  );

  it("accepts the grace limits 0 and 240", async () => {
    for (const grace of ["0", "240"]) {
      const result = await saveProfileAction(
        SLUG,
        IDLE,
        form({
          section: "policy",
          bookingPolicy: "",
          lateFee: "20",
          lateGrace: grace,
        })
      );
      expect(result).toMatchObject({ status: "success" });
    }
  });
});

describe("also offer as an add-on", () => {
  it("sends also_add_on with the categories", async () => {
    vi.mocked(createService).mockResolvedValue({} as never);
    await saveServiceAction(
      SLUG,
      IDLE,
      form({ ...SERVICE, alsoAddOn: "on", addOnCategory: ["Lashes"] })
    );
    expect(createService).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        is_add_on: false,
        also_add_on: true,
        add_on_categories: ["Lashes"],
      })
    );
  });

  it("sends also_add_on with no categories as null (every main service)", async () => {
    vi.mocked(createService).mockResolvedValue({} as never);
    await saveServiceAction(SLUG, IDLE, form({ ...SERVICE, alsoAddOn: "on" }));
    expect(createService).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ also_add_on: true, add_on_categories: null })
    );
  });

  it("never sends both: add-on only wins", async () => {
    vi.mocked(createService).mockResolvedValue({} as never);
    await saveServiceAction(
      SLUG,
      IDLE,
      form({ ...SERVICE, isAddOn: "on", alsoAddOn: "on" })
    );
    expect(createService).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({ is_add_on: true, also_add_on: false })
    );
  });

  it("sends false, never null, for a plain main service so it can be switched off", async () => {
    vi.mocked(updateService).mockResolvedValue({} as never);
    await saveServiceAction(
      SLUG,
      IDLE,
      form({ ...SERVICE, serviceId: SERVICE_ID })
    );
    expect(updateService).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      SERVICE_ID,
      expect.objectContaining({ also_add_on: false, is_add_on: false })
    );
  });
});

describe("new clients only (services)", () => {
  const NEW_CLIENTS = { newClientsOnly: "on" };

  it("sends the lead time and categories when the switch is on", async () => {
    vi.mocked(createService).mockResolvedValue({} as never);
    await saveServiceAction(
      SLUG,
      IDLE,
      form({
        ...SERVICE,
        ...NEW_CLIENTS,
        firstVisitLeadDays: "2",
        firstVisitCategory: ["Lashes", " Brows "],
      })
    );
    expect(createService).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      expect.objectContaining({
        new_clients_only: true,
        first_visit_lead_days: 2,
        first_visit_categories: ["Lashes", "Brows"],
      })
    );
  });

  it("sends null for a blank lead time and no categories", async () => {
    vi.mocked(updateService).mockResolvedValue({} as never);
    await saveServiceAction(
      SLUG,
      IDLE,
      form({
        ...SERVICE,
        serviceId: SERVICE_ID,
        ...NEW_CLIENTS,
        firstVisitLeadDays: " ",
      })
    );
    expect(updateService).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      SERVICE_ID,
      expect.objectContaining({
        new_clients_only: true,
        first_visit_lead_days: null,
        first_visit_categories: null,
      })
    );
  });

  it("sends the switch off with null lead time and categories, even if fields were sent", async () => {
    vi.mocked(updateService).mockResolvedValue({} as never);
    await saveServiceAction(
      SLUG,
      IDLE,
      form({
        ...SERVICE,
        serviceId: SERVICE_ID,
        firstVisitLeadDays: "5",
        firstVisitCategory: ["Lashes"],
      })
    );
    expect(updateService).toHaveBeenCalledWith(
      "tok",
      ORG_ID,
      SERVICE_ID,
      expect.objectContaining({
        new_clients_only: false,
        first_visit_lead_days: null,
        first_visit_categories: null,
      })
    );
  });

  it("refuses a lead time outside 0 to 60 without calling the API", async () => {
    const result = await saveServiceAction(
      SLUG,
      IDLE,
      form({ ...SERVICE, ...NEW_CLIENTS, firstVisitLeadDays: "61" })
    );
    expect(result).toMatchObject({
      status: "error",
      message: "Book-ahead days are a whole number from 0 to 60.",
    });
    expect(createService).not.toHaveBeenCalled();
  });

  it("refuses a fractional lead time", async () => {
    const result = await saveServiceAction(
      SLUG,
      IDLE,
      form({ ...SERVICE, ...NEW_CLIENTS, firstVisitLeadDays: "2.5" })
    );
    expect(result).toMatchObject({ status: "error" });
    expect(createService).not.toHaveBeenCalled();
  });

  it("refuses new-clients-only together with an add-on, without calling the API", async () => {
    const result = await saveServiceAction(
      SLUG,
      IDLE,
      form({ ...SERVICE, ...NEW_CLIENTS, isAddOn: "on" })
    );
    expect(result).toMatchObject({
      status: "error",
      message:
        "A service for new clients only cannot also be an add-on. Turn one of them off.",
    });
    expect(createService).not.toHaveBeenCalled();
  });
});

describe("closed days", () => {
  it("refuses a member before any add or reopen", async () => {
    org("member");
    expect(await saveClosureAction(SLUG, IDLE, form(CHRISTMAS))).toMatchObject({
      status: "error",
      kind: "forbidden",
    });
    expect(
      await reopenClosureAction(SLUG, CLOSURE_ID, IDLE, form({}))
    ).toMatchObject({ status: "error", kind: "forbidden" });
    expect(createClosure).not.toHaveBeenCalled();
    expect(deleteClosure).not.toHaveBeenCalled();
  });

  it("closes the typed days as whole local days, with the reason", async () => {
    org("admin");
    vi.mocked(createClosure).mockResolvedValue({
      id: CLOSURE_ID,
      starts_on: CHRISTMAS.startsOn,
      ends_on: CHRISTMAS.endsOn,
      reason: "Christmas",
      created_at: "2026-11-01T12:00:00Z",
      affected_bookings: [],
    });
    expect(await saveClosureAction(SLUG, IDLE, form(CHRISTMAS))).toEqual({
      status: "success",
      message: "Closed days added.",
      affected: [],
    });
    expect(createClosure).toHaveBeenCalledWith("tok", ORG_ID, {
      starts_on: "2026-12-25",
      ends_on: "2026-12-25",
      reason: "Christmas",
    });
    expect(revalidatePath).toHaveBeenCalledWith(`/studio/${SLUG}/settings`);
  });

  it("sends a null reason when none is typed, and returns the bookings the API reports", async () => {
    org("owner");
    vi.mocked(createClosure).mockResolvedValue({
      id: CLOSURE_ID,
      starts_on: "2026-12-30",
      ends_on: "2027-01-02",
      reason: null,
      created_at: "2026-11-01T12:00:00Z",
      affected_bookings: [
        {
          id: "99999999-9999-4999-8999-999999999999",
          starts_at: "2026-12-31T13:00:00Z",
          customer_first_name: "Ana",
        },
      ],
    });
    const result = await saveClosureAction(
      SLUG,
      IDLE,
      form({ startsOn: "2026-12-30", endsOn: "2027-01-02", reason: "  " })
    );
    expect(createClosure).toHaveBeenCalledWith("tok", ORG_ID, {
      starts_on: "2026-12-30",
      ends_on: "2027-01-02",
      reason: null,
    });
    expect(result).toMatchObject({
      status: "success",
      affected: [
        {
          id: "99999999-9999-4999-8999-999999999999",
          startsAt: "2026-12-31T13:00:00Z",
          customerFirstName: "Ana",
        },
      ],
    });
  });

  it("refuses an end before the start, or a missing day, without calling the API", async () => {
    org("admin");
    expect(
      await saveClosureAction(
        SLUG,
        IDLE,
        form({ ...CHRISTMAS, endsOn: "2026-12-24" })
      )
    ).toMatchObject({
      status: "error",
      kind: "invalid",
      fields: { endsOn: "The end date can't be before the start date." },
    });
    expect(
      await saveClosureAction(SLUG, IDLE, form({ ...CHRISTMAS, startsOn: "" }))
    ).toMatchObject({
      fields: { startsOn: "Choose the first closed day." },
    });
    expect(createClosure).not.toHaveBeenCalled();
  });

  it("refuses a reason over the API's limit without calling the API", async () => {
    org("admin");
    expect(
      await saveClosureAction(
        SLUG,
        IDLE,
        form({ ...CHRISTMAS, reason: "x".repeat(201) })
      )
    ).toMatchObject({
      status: "error",
      kind: "invalid",
      fields: { reason: "Keep the reason to 200 characters or fewer." },
    });
    expect(createClosure).not.toHaveBeenCalled();
  });

  it("maps the API's own 422 to the field it names, without reporting it", async () => {
    org("admin");
    vi.mocked(createClosure).mockRejectedValue(
      apiError(422, {
        detail: "Validation error",
        errors: [
          {
            type: "value_error",
            loc: ["body"],
            msg: "Value error, ends_on must not be before starts_on",
          },
        ],
      })
    );
    expect(await saveClosureAction(SLUG, IDLE, form(CHRISTMAS))).toMatchObject({
      status: "error",
      kind: "invalid",
      message: "Check the highlighted fields.",
      fields: { endsOn: "The end date can't be before the start date." },
    });
    expect(reportError).not.toHaveBeenCalled();
  });

  it("reports a server fault from the save", async () => {
    org("admin");
    const fault = apiError(500);
    vi.mocked(createClosure).mockRejectedValue(fault);
    expect(await saveClosureAction(SLUG, IDLE, form(CHRISTMAS))).toMatchObject({
      status: "error",
      kind: "unavailable",
    });
    expect(reportError).toHaveBeenCalledWith(fault, "studio");
  });

  it("reopens one closure for the resolved organisation", async () => {
    org("owner");
    vi.mocked(deleteClosure).mockResolvedValue(undefined);
    expect(await reopenClosureAction(SLUG, CLOSURE_ID, IDLE, form({}))).toEqual(
      { status: "success", message: "Closed days reopened." }
    );
    expect(deleteClosure).toHaveBeenCalledWith("tok", ORG_ID, CLOSURE_ID);
  });

  it("treats a closure already gone (404) as reopened, revalidates and reports nothing", async () => {
    org("admin");
    vi.mocked(deleteClosure).mockRejectedValue(apiError(404, { detail: "x" }));
    expect(await reopenClosureAction(SLUG, CLOSURE_ID, IDLE, form({}))).toEqual(
      { status: "success", message: "Closed days reopened." }
    );
    expect(revalidatePath).toHaveBeenCalledWith(`/studio/${SLUG}/settings`);
    expect(reportError).not.toHaveBeenCalled();
  });

  it("still reports a server fault from the reopen", async () => {
    org("admin");
    const fault = apiError(500);
    vi.mocked(deleteClosure).mockRejectedValue(fault);
    expect(
      await reopenClosureAction(SLUG, CLOSURE_ID, IDLE, form({}))
    ).toMatchObject({ status: "error", kind: "unavailable" });
    expect(reportError).toHaveBeenCalledWith(fault, "studio");
  });
});

describe("gallery", () => {
  const PHOTO = "88888888-8888-4888-8888-888888888888";
  const FILE = "99999999-9999-4999-8999-999999999999";
  const STORED_PHOTO = { id: PHOTO, file_id: FILE };

  beforeEach(() => {
    org("admin");
  });

  it("starts a booking-gallery upload with the 5 MB limit", async () => {
    vi.mocked(createGalleryUpload).mockResolvedValue({
      id: FILE,
      url: "https://storage.test/put",
      headers: {},
    } as never);

    expect(
      await startGalleryUploadAction(SLUG, {
        contentType: "image/webp",
        sizeBytes: 4 * 1024 * 1024,
      })
    ).toMatchObject({ ok: true, target: { id: FILE } });
    expect(createGalleryUpload).toHaveBeenCalledWith("tok", ORG_ID, {
      content_type: "image/webp",
      size_bytes: 4 * 1024 * 1024,
    });
    expect(
      await startGalleryUploadAction(SLUG, {
        contentType: "image/webp",
        sizeBytes: 6 * 1024 * 1024,
      })
    ).toMatchObject({ ok: false, message: expect.stringContaining("5 MB") });
    expect(
      await startGalleryUploadAction(SLUG, {
        contentType: "image/svg+xml",
        sizeBytes: 10,
      })
    ).toMatchObject({ ok: false });
    expect(createGalleryUpload).toHaveBeenCalledTimes(1);
  });

  it("words a refused photograph without pointing at the profile save", async () => {
    vi.mocked(createGalleryUpload).mockRejectedValue(apiError(503, {}));
    expect(
      await startGalleryUploadAction(SLUG, {
        contentType: "image/png",
        sizeBytes: 10,
      })
    ).toEqual({
      ok: false,
      message:
        "Photo uploads are not available right now. Try again later. Your other settings are not affected.",
    });
  });

  it("confirms a finished photograph upload and refuses a malformed id", async () => {
    vi.mocked(completeLogoUpload).mockResolvedValue({ id: FILE } as never);
    expect(await finishGalleryUploadAction(SLUG, FILE)).toEqual({
      ok: true,
      fileId: FILE,
    });
    expect(await finishGalleryUploadAction(SLUG, "nope")).toMatchObject({
      ok: false,
    });
    vi.mocked(completeLogoUpload).mockRejectedValue(apiError(409, {}));
    expect(await finishGalleryUploadAction(SLUG, FILE)).toMatchObject({
      ok: false,
    });
  });

  it("adds a photograph and answers the stored gallery", async () => {
    vi.mocked(addGalleryPhoto).mockResolvedValue(STORED_PHOTO as never);
    vi.mocked(listGallery).mockResolvedValue([STORED_PHOTO] as never);

    expect(await addGalleryPhotoAction(SLUG, FILE)).toEqual({
      ok: true,
      photos: [{ id: PHOTO, fileId: FILE }],
    });
    expect(addGalleryPhoto).toHaveBeenCalledWith("tok", ORG_ID, FILE);
    expect(revalidatePath).toHaveBeenCalledWith(`/studio/${SLUG}/settings`);
  });

  it("refuses a malformed file id or photograph id before any call", async () => {
    expect(await addGalleryPhotoAction(SLUG, "nope")).toMatchObject({
      ok: false,
    });
    expect(await removeGalleryPhotoAction(SLUG, "nope")).toMatchObject({
      ok: false,
    });
    expect(await reorderGalleryAction(SLUG, [])).toMatchObject({ ok: false });
    expect(await reorderGalleryAction(SLUG, [PHOTO, "nope"])).toMatchObject({
      ok: false,
    });
    expect(addGalleryPhoto).not.toHaveBeenCalled();
    expect(removeGalleryPhoto).not.toHaveBeenCalled();
    expect(reorderGallery).not.toHaveBeenCalled();
  });

  it("removes a photograph and answers what is left", async () => {
    vi.mocked(removeGalleryPhoto).mockResolvedValue(undefined as never);
    vi.mocked(listGallery).mockResolvedValue([] as never);

    expect(await removeGalleryPhotoAction(SLUG, PHOTO)).toEqual({
      ok: true,
      photos: [],
    });
    expect(removeGalleryPhoto).toHaveBeenCalledWith("tok", ORG_ID, PHOTO);
  });

  it("saves the order and answers it", async () => {
    vi.mocked(reorderGallery).mockResolvedValue([STORED_PHOTO] as never);

    expect(await reorderGalleryAction(SLUG, [PHOTO])).toEqual({
      ok: true,
      photos: [{ id: PHOTO, fileId: FILE }],
    });
    expect(reorderGallery).toHaveBeenCalledWith("tok", ORG_ID, [PHOTO]);
    expect(revalidatePath).toHaveBeenCalledWith(`/studio/${SLUG}/settings`);
  });

  it("words a stale photograph in a reorder as not found", async () => {
    vi.mocked(reorderGallery).mockRejectedValue(apiError(404, {}));
    expect(await reorderGalleryAction(SLUG, [PHOTO])).toMatchObject({
      ok: false,
    });
  });

  it("reads the stored gallery back, and words a failed read", async () => {
    vi.mocked(listGallery).mockResolvedValue([STORED_PHOTO] as never);
    expect(await loadGalleryAction(SLUG)).toEqual({
      ok: true,
      photos: [{ id: PHOTO, fileId: FILE }],
    });

    vi.mocked(listGallery).mockRejectedValue(apiError(500));
    expect(await loadGalleryAction(SLUG)).toMatchObject({ ok: false });
  });

  it("refuses a member before any gallery call", async () => {
    org("member");
    for (const result of [
      await startGalleryUploadAction(SLUG, {
        contentType: "image/png",
        sizeBytes: 10,
      }),
      await finishGalleryUploadAction(SLUG, FILE),
      await addGalleryPhotoAction(SLUG, FILE),
      await removeGalleryPhotoAction(SLUG, PHOTO),
      await reorderGalleryAction(SLUG, [PHOTO]),
      await loadGalleryAction(SLUG),
    ]) {
      expect(result).toEqual({
        ok: false,
        message: expect.stringMatching(ADMIN_ACCESS),
      });
    }
    expect(createGalleryUpload).not.toHaveBeenCalled();
    expect(addGalleryPhoto).not.toHaveBeenCalled();
    expect(listGallery).not.toHaveBeenCalled();
  });

  it("answers the refusal when adding or removing is refused", async () => {
    vi.mocked(addGalleryPhoto).mockRejectedValue(apiError(409, {}));
    expect(await addGalleryPhotoAction(SLUG, FILE)).toMatchObject({
      ok: false,
    });
    vi.mocked(removeGalleryPhoto).mockRejectedValue(apiError(404, {}));
    expect(await removeGalleryPhotoAction(SLUG, PHOTO)).toMatchObject({
      ok: false,
    });
  });
});

describe("provider offers", () => {
  const OFFER = saveProviderOfferAction.bind(
    null,
    SLUG,
    PROVIDER_ID,
    SERVICE_ID
  );
  const CLEAR = clearProviderOfferAction.bind(
    null,
    SLUG,
    PROVIDER_ID,
    SERVICE_ID
  );

  it("refuses a member before any set or clear", async () => {
    org("member");
    expect(
      await OFFER(IDLE, form({ price: "30", length: "90" }))
    ).toMatchObject({ status: "error", kind: "forbidden" });
    expect(await CLEAR(IDLE, form({}))).toMatchObject({
      status: "error",
      kind: "forbidden",
    });
    expect(setProviderOffer).not.toHaveBeenCalled();
    expect(clearProviderOffer).not.toHaveBeenCalled();
  });

  it("sends this person's price (in minor units) and length", async () => {
    org("admin");
    vi.mocked(setProviderOffer).mockResolvedValue({} as never);
    expect(
      await OFFER(IDLE, form({ price: "300", length: "90" }))
    ).toMatchObject({
      status: "success",
      message: "Saved. Bookings made from now on use this price and length.",
    });
    expect(setProviderOffer).toHaveBeenCalledWith(
      session.accessToken,
      ORG_ID,
      PROVIDER_ID,
      SERVICE_ID,
      { price_minor: 30_000, duration_min: 90 }
    );
    expect(revalidatePath).toHaveBeenCalledWith(`/studio/${SLUG}/people`);
  });

  it("leaves a blank price as the service's own, sending null", async () => {
    org("admin");
    vi.mocked(setProviderOffer).mockResolvedValue({} as never);
    await OFFER(IDLE, form({ price: " ", length: "75" }));
    expect(setProviderOffer).toHaveBeenCalledWith(
      session.accessToken,
      ORG_ID,
      PROVIDER_ID,
      SERVICE_ID,
      { price_minor: null, duration_min: 75 }
    );
  });

  it("clears the offer when both fields are blank", async () => {
    org("admin");
    vi.mocked(clearProviderOffer).mockResolvedValue(undefined);
    expect(await OFFER(IDLE, form({ price: "", length: "" }))).toMatchObject({
      status: "success",
      message: "Cleared. The service's own price and length apply again.",
    });
    expect(clearProviderOffer).toHaveBeenCalledWith(
      session.accessToken,
      ORG_ID,
      PROVIDER_ID,
      SERVICE_ID
    );
    expect(setProviderOffer).not.toHaveBeenCalled();
  });

  it("clears from the clear button", async () => {
    org("admin");
    vi.mocked(clearProviderOffer).mockResolvedValue(undefined);
    expect(await CLEAR(IDLE, form({}))).toMatchObject({ status: "success" });
    expect(clearProviderOffer).toHaveBeenCalledTimes(1);
  });

  it("refuses values outside the API's limits before any call", async () => {
    org("admin");
    expect(await OFFER(IDLE, form({ price: "abc", length: "" }))).toMatchObject(
      {
        status: "error",
        kind: "invalid",
        fields: { price: expect.stringContaining("amount like 25") },
      }
    );
    expect(await OFFER(IDLE, form({ price: "", length: "4" }))).toMatchObject({
      status: "error",
      fields: { length: expect.stringContaining("5 to 720") },
    });
    expect(await OFFER(IDLE, form({ price: "", length: "721" }))).toMatchObject(
      { status: "error", fields: { length: expect.any(String) } }
    );
    expect(
      await OFFER(IDLE, form({ price: "", length: "60.5" }))
    ).toMatchObject({
      status: "error",
      fields: { length: expect.any(String) },
    });
    expect(
      await OFFER(IDLE, form({ price: "1000000.01", length: "" }))
    ).toMatchObject({
      status: "error",
      fields: { price: "Prices are at most 1,000,000." },
    });
    expect(setProviderOffer).not.toHaveBeenCalled();
    expect(clearProviderOffer).not.toHaveBeenCalled();
  });

  it("accepts the largest price the API allows", async () => {
    org("admin");
    vi.mocked(setProviderOffer).mockResolvedValue({} as never);
    await OFFER(IDLE, form({ price: "1000000", length: "720" }));
    expect(setProviderOffer).toHaveBeenCalledWith(
      session.accessToken,
      ORG_ID,
      PROVIDER_ID,
      SERVICE_ID,
      { price_minor: 100_000_000, duration_min: 720 }
    );
  });

  it("names a provider or service id that is not valid, before any call", async () => {
    org("admin");
    const bad = saveProviderOfferAction.bind(
      null,
      SLUG,
      "not-a-uuid",
      SERVICE_ID
    );
    expect(await bad(IDLE, form({ price: "30" }))).toMatchObject({
      status: "error",
      message: "That service is no longer offered by this person.",
    });
    expect(setProviderOffer).not.toHaveBeenCalled();
  });

  it("shows an API refusal as an error and does not report a 404", async () => {
    org("admin");
    vi.mocked(setProviderOffer).mockRejectedValue(
      apiError(404, { detail: "Not found" })
    );
    expect(await OFFER(IDLE, form({ price: "30", length: "" }))).toMatchObject({
      status: "error",
      kind: "not_found",
    });
    expect(reportError).not.toHaveBeenCalled();
  });
});
