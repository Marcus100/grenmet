import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { GeoFile, Ring } from "@/data/types";
import { FlatMap } from "./flat-map";

const rings: Ring[] = [
  [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 0],
  ],
];
const geo = {
  constituencies: { A: { rings, label: [0, 0] } },
  divisions: {},
  inset: { x0: 0, x1: 1, y0: 0, y1: 1 },
  land: rings,
} as unknown as GeoFile;

afterEach(cleanup);

describe("FlatMap roles", () => {
  // axe nested-interactive: an img role may not contain focusable links.
  it("is a labelled group when regions link, so the links stay reachable", () => {
    render(
      <FlatMap
        geo={geo}
        label="Linked map"
        regions={[{ code: "A", fill: "red", href: "/a", title: "Region A" }]}
      />
    );
    expect(screen.getByRole("group", { name: "Linked map" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Region A" })).toBeTruthy();
  });

  it("stays an image when no region links", () => {
    render(
      <FlatMap
        geo={geo}
        label="Plain map"
        regions={[{ code: "A", fill: "red", title: "Region A" }]}
      />
    );
    expect(screen.getByRole("img", { name: "Plain map" })).toBeTruthy();
  });
});
