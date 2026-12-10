// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import type { ComponentType } from "react";
import { describe, expect, it } from "vitest";
import AccessLoading from "@/app/access/loading";
import AppsLoading from "@/app/apps/loading";
import BookingsLoading from "@/app/bookings/loading";
import OrganisationRewardsLoading from "@/app/organisations/[organisationId]/rewards/loading";
import VenueCodeLoading from "@/app/organisations/[organisationId]/rewards/venues/[venueId]/code/loading";
import AcceptLoading from "@/app/organisations/accept/loading";
import OrganisationsLoading from "@/app/organisations/loading";
import PersonalInfoLoading from "@/app/profile/loading";
import RewardsLoading from "@/app/rewards/loading";
import SecurityLoading from "@/app/security/loading";
import PasswordLoading from "@/app/security/password/loading";
import SessionsLoading from "@/app/security/sessions/loading";

const LOADING_SENTENCE = /^Loading .+…$/u;

// The page that each loading file stands in for: its title and the section the
// navigation marks as current. A skeleton with another title would jump on load.
const CASES: readonly [string, ComponentType, string, string][] = [
  ["bookings", BookingsLoading, "My bookings", "My bookings"],
  ["security", SecurityLoading, "Security", "Security"],
  ["security/password", PasswordLoading, "Password", "Security"],
  ["security/sessions", SessionsLoading, "Your devices", "Security"],
  ["organisations", OrganisationsLoading, "Organisations", "Organisations"],
  [
    "organisations/accept",
    AcceptLoading,
    "Join an organisation",
    "Organisations",
  ],
  [
    "organisations/[id]/rewards",
    OrganisationRewardsLoading,
    "Organisation rewards",
    "Organisations",
  ],
  [
    "organisations/[id]/rewards/venues/[id]/code",
    VenueCodeLoading,
    "Check-in code",
    "Organisations",
  ],
  ["rewards", RewardsLoading, "Rewards", "Rewards"],
  ["access", AccessLoading, "Access", "Access"],
  ["apps", AppsLoading, "Apps", "Apps"],
  ["profile", PersonalInfoLoading, "Personal info", "Personal info"],
];

describe.each(CASES)("%s loading", (_route, Loading, title, current) => {
  it("draws the page frame with its real title, and says it is loading", () => {
    render(<Loading />);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(LOADING_SENTENCE);
    // The status text sits outside the busy region, so it stays reachable.
    const status = screen.getByRole("status");
    expect(status.closest("[aria-busy]")).toBeNull();
    expect(
      screen.getByRole("main").querySelector('[aria-busy="true"]')
    ).toBeTruthy();
    expect(screen.getByRole("main").id).toBe("main-content");
    expect(
      screen
        .getByRole("navigation", { name: "Account" })
        .querySelector('[aria-current="page"]')?.textContent
    ).toContain(current);
  });
});

describe("security loading", () => {
  it("keeps the secondary security links and the real section headings", () => {
    render(<SecurityLoading />);
    expect(
      screen
        .getByRole("navigation", { name: "Security sections" })
        .querySelector('[aria-current="page"]')?.textContent
    ).toBe("Security");
    for (const heading of [
      "Two-step verification",
      "Sign-in methods",
      "Email address",
    ]) {
      expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
    }
  });
});

describe("personal info loading", () => {
  it("keeps the real section headings and a row per detail", () => {
    render(<PersonalInfoLoading />);
    for (const heading of ["Profile photo", "Details"]) {
      expect(
        screen.getByRole("heading", { level: 2, name: heading })
      ).toBeTruthy();
    }
    // Name, email, phone number, username, member since.
    expect(
      screen
        .getByRole("heading", { name: "Details" })
        .parentElement?.querySelectorAll(".py-5")
    ).toHaveLength(5);
  });
});
