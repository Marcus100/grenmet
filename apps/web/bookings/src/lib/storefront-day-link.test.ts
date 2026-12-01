import { describe, expect, it } from "vitest";
import { storefrontDayLinks } from "./storefront-day-link";

const SERVICE = "5d6c0a52-7c12-4c53-9e0f-9d8f2b2f6c10";

describe("storefrontDayLinks", () => {
  it("opens on the times of the linked service and day from the waitlist link", () => {
    expect(
      storefrontDayLinks({ date: "2027-01-05", service: SERVICE }, SERVICE)
    ).toEqual({ initialDay: "2027-01-05", initialOnTimes: true });
  });

  it("does not move to the times without a service", () => {
    expect(storefrontDayLinks({ date: "2027-01-05" }, undefined)).toEqual({
      initialDay: "2027-01-05",
      initialOnTimes: false,
    });
  });

  it("keeps the flow's own ?day= as a remembered day only", () => {
    expect(
      storefrontDayLinks({ day: "2027-01-06", service: SERVICE }, SERVICE)
    ).toEqual({ initialDay: "2027-01-06", initialOnTimes: false });
  });

  it("ignores a date that is not a real calendar day", () => {
    expect(storefrontDayLinks({ date: "2027-02-30" }, SERVICE)).toEqual({
      initialDay: undefined,
      initialOnTimes: false,
    });
  });

  it("lets the visitor's chosen day win over the email's date after a reload", () => {
    expect(
      storefrontDayLinks(
        { date: "2027-01-05", day: "2027-01-09", service: SERVICE },
        SERVICE
      )
    ).toEqual({ initialDay: "2027-01-09", initialOnTimes: false });
  });
});
