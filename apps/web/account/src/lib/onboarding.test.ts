import type { AccountProfilePublic } from "@barrelsgd/api-client";
import { describe, expect, it } from "vitest";
import {
  firstOpenStep,
  nextStep,
  onboardingHref,
  parseStep,
  profilePercent,
  shouldStartOnboarding,
} from "./onboarding";

const NEW: AccountProfilePublic = {
  email: "kezia@example.com",
  first_name: "kezia",
  last_name: "",
  name_is_placeholder: true,
  phone: null,
};
const FULL: AccountProfilePublic = {
  ...NEW,
  first_name: "Kezia",
  name_is_placeholder: false,
  phone: "+14734401234",
};

describe("onboarding steps", () => {
  it("parses only known steps", () => {
    expect(parseStep("phone")).toBe("phone");
    expect(parseStep("//evil.example")).toBeNull();
    expect(parseStep(["name"])).toBeNull();
    expect(parseStep(undefined)).toBeNull();
  });

  it("orders the steps and ends after preferences", () => {
    expect(nextStep("name")).toBe("phone");
    expect(nextStep("phone")).toBe("photo");
    expect(nextStep("photo")).toBe("preferences");
    expect(nextStep("preferences")).toBeNull();
    expect(onboardingHref("photo")).toBe("/welcome?step=photo");
  });

  it("resumes at the first empty field", () => {
    expect(firstOpenStep(NEW, false)).toBe("name");
    expect(
      firstOpenStep(
        { ...NEW, first_name: "Kezia", name_is_placeholder: false },
        false
      )
    ).toBe("phone");
    expect(firstOpenStep({ ...FULL, phone: null }, true)).toBe("phone");
    expect(firstOpenStep(FULL, false)).toBe("photo");
    expect(firstOpenStep(FULL, null)).toBe("photo");
    expect(firstOpenStep(FULL, true)).toBe("preferences");
  });

  it("counts the done rows as a percent", () => {
    expect(profilePercent(NEW, false)).toBe(25);
    expect(profilePercent(NEW, false, "fix")).toBe(40);
    expect(profilePercent(FULL, false)).toBe(75);
    expect(profilePercent(FULL, true, "first")).toBe(80);
    expect(profilePercent(FULL, true, "fix")).toBe(100);
  });

  it("starts only for a new account that has not skipped", () => {
    expect(shouldStartOnboarding(NEW, false)).toBe(true);
    expect(shouldStartOnboarding(NEW, true)).toBe(false);
    expect(shouldStartOnboarding(FULL, false)).toBe(false);
  });
});
