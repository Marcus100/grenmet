import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveOrganiserProfile } from "@/data/actions";
import { OrganiserSettingsForm } from "./organiser-settings-form";

const refresh = vi.fn();
const RE_COLOUR = /colour/iu;

vi.mock("@/data/actions", () => ({ saveOrganiserProfile: vi.fn() }));
vi.mock("@/lib/report-error", () => ({ reportError: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/dash/settings",
  useRouter: () => ({ push: vi.fn(), refresh }),
}));

const LINKS = {
  website: "https://crew.gd/",
  email: "hello@crew.gd",
  phone: "+14734401234",
  whatsapp: null,
  instagram: "crew.gd",
  facebook: null,
  tiktok: "crew_gd",
};

function form(canEdit = true) {
  return render(
    <OrganiserSettingsForm
      bio="Harbour fetes."
      canEdit={canEdit}
      links={LINKS}
      name="Fete Crew"
      organiserSlug="fete-crew"
    />
  );
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("OrganiserSettingsForm", () => {
  it("starts from the saved profile and links", () => {
    form();
    expect(screen.getByLabelText("Organiser name")).toHaveValue("Fete Crew");
    expect(screen.getByLabelText("About")).toHaveValue("Harbour fetes.");
    expect(screen.getByLabelText("Website")).toHaveValue("https://crew.gd/");
    expect(screen.getByLabelText("Public email")).toHaveValue("hello@crew.gd");
    expect(screen.getByLabelText("Public phone")).toHaveValue("+14734401234");
    expect(screen.getByLabelText("WhatsApp")).toHaveValue("");
    expect(screen.getByLabelText("Instagram")).toHaveValue("crew.gd");
    expect(screen.getByLabelText("TikTok")).toHaveValue("crew_gd");
    // Brand colour has its own issue: not on this form.
    expect(screen.queryByLabelText(RE_COLOUR)).toBeNull();
  });

  it("saves trimmed values, sends blanks to clear links, then refreshes", async () => {
    vi.mocked(saveOrganiserProfile).mockResolvedValue({
      ok: true,
      data: undefined,
    });
    form();
    type("Organiser name", "  Fete Crew Two ");
    type("WhatsApp", " +1 473 440 5678 ");
    type("Facebook", "https://www.facebook.com/fetecrew");
    type("TikTok", "   ");
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));

    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(saveOrganiserProfile).toHaveBeenCalledWith("fete-crew", {
      name: "Fete Crew Two",
      bio: "Harbour fetes.",
      website_url: "https://crew.gd/",
      public_email: "hello@crew.gd",
      public_phone: "+14734401234",
      whatsapp: "+1 473 440 5678",
      instagram: "crew.gd",
      facebook: "https://www.facebook.com/fetecrew",
      tiktok: "",
    });
    expect(screen.getByRole("status")).toHaveTextContent("Profile saved.");
  });

  it("shows the API's message when a link is refused", async () => {
    vi.mocked(saveOrganiserProfile).mockResolvedValue({
      ok: false,
      error: "Value error, The link must start with https://",
    });
    form();
    type("Website", "https://crew.gd/new");
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The link must start with https://"
    );
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("sends the organiser it was rendered for, from a hidden field", async () => {
    vi.mocked(saveOrganiserProfile).mockResolvedValue({
      ok: false,
      error:
        "You switched organiser in another tab, so nothing was saved. Reload Settings to edit the organiser you are on now.",
    });
    const { container } = form();
    expect(
      container.querySelector('input[type="hidden"][name="organiser"]')
    ).toHaveValue("fete-crew");
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "nothing was saved"
    );
    expect(vi.mocked(saveOrganiserProfile).mock.calls[0]?.[0]).toBe(
      "fete-crew"
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it("is read-only until the organiser is approved", () => {
    form(false);
    expect(screen.getByLabelText("Organiser name")).toBeDisabled();
    expect(screen.getByLabelText("Website")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save profile" })).toBeDisabled();
  });
});
