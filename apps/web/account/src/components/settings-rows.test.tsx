import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatusBadge } from "./settings-rows";

describe("StatusBadge", () => {
  it("writes every tone in ink or muted text, never green on the green tint (#2633)", () => {
    render(
      <>
        <StatusBadge tone="on">Joined</StatusBadge>
        <StatusBadge tone="off">Not joined</StatusBadge>
        <StatusBadge tone="neutral">Waiting</StatusBadge>
      </>
    );
    expect(screen.getByText("Joined").className).toContain("text-foreground");
    expect(screen.getByText("Joined").className).not.toContain("text-success");
    expect(screen.getByText("Not joined").className).toContain(
      "text-muted-foreground"
    );
  });
});
