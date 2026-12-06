import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import PrivacyPage from "./page";

const TURNSTILE = /Cloudflare Turnstile/u;
const THIRTY = /7 days after the last confirmation email/u;
const BOTH_SERVICES = /Google Analytics\s+and PostHog count/u;
const NOT_BEFORE_ACCEPT = /Nothing in this paragraph runs unless you/u;
const IP_ADDRESS = /Both services receive your IP address/u;
const IDENTIFIER = /PostHog stores an anonymous identifier in your\s+browser/u;
const LOCATION_OFF = /switched off its location lookup/u;

it("states the retention periods and the Turnstile processing", () => {
  render(<PrivacyPage />);
  expect(screen.getByRole("heading", { name: "Privacy" })).toBeTruthy();
  expect(screen.getByText(TURNSTILE)).toBeTruthy();
  expect(screen.getByText(THIRTY)).toBeTruthy();
});

it("says what PostHog and Google Analytics receive after Accept", () => {
  render(<PrivacyPage />);
  expect(
    screen.getByRole("heading", { name: "Analytics and cookies" })
  ).toBeTruthy();
  expect(screen.getByText(BOTH_SERVICES)).toBeTruthy();
  expect(screen.getByText(NOT_BEFORE_ACCEPT)).toBeTruthy();
  expect(screen.getByText(IP_ADDRESS)).toBeTruthy();
  expect(screen.getByText(IDENTIFIER)).toBeTruthy();
  expect(screen.getByText(LOCATION_OFF)).toBeTruthy();
});
