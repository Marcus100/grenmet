import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AvatarMenu } from "./avatar-menu";

describe("AvatarMenu", () => {
  it("names the trigger starting with the visible initials (#2633)", () => {
    render(
      <AvatarMenu email="ada@example.com" name="Ada Lovelace" photoSrc={null} />
    );
    const trigger = screen.getByRole("button");
    const label = trigger.getAttribute("aria-label") ?? "";
    expect(label).toBe("AL, your account menu");
    expect(label).toContain(trigger.textContent?.trim() ?? "");
  });
});
