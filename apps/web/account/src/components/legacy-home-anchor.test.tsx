import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

import { LegacyHomeAnchor } from "./legacy-home-anchor";

afterEach(() => {
  cleanup();
  replace.mockClear();
  window.location.hash = "";
});

describe("LegacyHomeAnchor", () => {
  it.each([
    ["#profile-photo", "/profile#profile-photo"],
    ["#appearance", "/appearance"],
  ])("sends the old home link %s on to %s", (hash, target) => {
    window.location.hash = hash;
    render(<LegacyHomeAnchor />);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(target);
  });

  it.each([
    "",
    "#main-content",
    "#constructor",
    "#__proto__",
    "#//evil.example",
  ])("stays on the home page for %j", (hash) => {
    window.location.hash = hash;
    render(<LegacyHomeAnchor />);
    expect(replace).not.toHaveBeenCalled();
  });
});
