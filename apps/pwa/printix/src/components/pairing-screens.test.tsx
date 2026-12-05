// @vitest-environment jsdom
import { takeInstallPrompt } from "@barrelsgd/pwa-kit/lib/install-prompt";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PairingWelcome } from "@/components/pairing-screens";

const INSTALL_CARD = { name: "Install the scanner" };
const INSTALL_FIRST = /add the scanner to your Home Screen before you pair/u;
const SAFARI_DOES_NOT_CARRY = /A pairing made in Safari does not carry over/u;
const ONE_TAP = "Add the scanner to your home screen to open it in one tap.";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
const IPAD_AS_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";

function onIphone() {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPHONE);
}

/** Chrome offers its install prompt. Returns the prompt, to count its calls. */
function browserOffersInstall() {
  const prompt = vi.fn(async () => undefined);
  act(() => {
    window.dispatchEvent(
      Object.assign(new Event("beforeinstallprompt"), { prompt })
    );
  });
  return prompt;
}

function standalone(value: boolean) {
  window.matchMedia = vi.fn(
    () => ({ matches: value }) as unknown as MediaQueryList
  );
}

beforeEach(() => {
  localStorage.clear();
  standalone(false);
});

afterEach(() => {
  cleanup();
  // A browser install prompt left waiting by one test must not reach the next.
  takeInstallPrompt();
  // Set by the iPad test; jsdom has none of its own.
  Reflect.deleteProperty(navigator, "maxTouchPoints");
  vi.restoreAllMocks();
});

describe("the install card on the pairing screen", () => {
  it("shows on iPhone before pairing, with the steps and the reason to install first", () => {
    onIphone();
    render(<PairingWelcome badLink={false} />);

    const card = screen.getByRole("region", INSTALL_CARD);
    expect(card).toHaveTextContent(INSTALL_FIRST);
    expect(card).toHaveTextContent(SAFARI_DOES_NOT_CARRY);
    const steps = within(card).getAllByRole("listitem");
    expect(steps[0]).toHaveTextContent("Tap Share in your browser.");
    expect(steps[1]).toHaveTextContent("Then tap Add to Home Screen.");
    expect(within(card).queryByRole("button", { name: "Install" })).toBeNull();
    // How to pair is still on the page, above the card.
    expect(screen.getByText("Pair this phone")).toBeInTheDocument();
  });

  it("shows on an iPad that reports itself as a Mac", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPAD_AS_MAC);
    // jsdom has no maxTouchPoints; an iPad has a touch screen.
    Object.defineProperty(navigator, "maxTouchPoints", {
      configurable: true,
      value: 5,
    });
    render(<PairingWelcome badLink={false} />);

    expect(screen.getByRole("region", INSTALL_CARD)).toHaveTextContent(
      INSTALL_FIRST
    );
  });

  it("offers one-tap install on Android once the browser has offered it", () => {
    const prompt = browserOffersInstall();
    render(<PairingWelcome badLink={false} />);

    const card = screen.getByRole("region", INSTALL_CARD);
    expect(card).toHaveTextContent(ONE_TAP);
    // The iPhone advice is for iPhone only.
    expect(card).not.toHaveTextContent(INSTALL_FIRST);
    expect(within(card).queryAllByRole("listitem")).toHaveLength(0);

    fireEvent.click(within(card).getByRole("button", { name: "Install" }));
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it("shows nothing on Android while the browser has not offered to install", () => {
    render(<PairingWelcome badLink={false} />);
    expect(screen.queryByRole("region", INSTALL_CARD)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();

    // The browser's offer can arrive later, while the screen is open.
    browserOffersInstall();
    expect(screen.getByRole("region", INSTALL_CARD)).toBeVisible();
  });

  it.each([
    ["iPhone", onIphone],
    ["Android", browserOffersInstall],
  ])(
    "goes away with Not now on %s and stays away on the next opening",
    (_name, platform) => {
      platform();
      const first = render(<PairingWelcome badLink={false} />);
      fireEvent.click(screen.getByRole("button", { name: "Not now" }));
      expect(screen.queryByRole("region", INSTALL_CARD)).toBeNull();
      first.unmount();

      render(<PairingWelcome badLink={false} />);
      expect(screen.queryByRole("region", INSTALL_CARD)).toBeNull();
      expect(screen.getByText("Pair this phone")).toBeInTheDocument();
    }
  );

  it.each([
    ["iPhone", onIphone],
    ["Android", browserOffersInstall],
  ])("shows nothing in the installed app on %s", (_name, platform) => {
    standalone(true);
    platform();
    render(<PairingWelcome badLink={false} />);
    expect(screen.queryByRole("region", INSTALL_CARD)).toBeNull();
  });
});
