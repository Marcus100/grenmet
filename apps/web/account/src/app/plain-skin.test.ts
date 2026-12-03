import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The account app's "Plain" skin (owner decision 3 Dec 2026): the brand values
// from apps/web/barrels/brand.css, account-scoped, checked for WCAG AA.
const css = readFileSync(
  path.resolve(import.meta.dirname, "./globals.css"),
  "utf8"
);

const HEX = /^#[0-9a-f]{6}$/u;
const TOKEN = /--account-([a-z-]+):\s*(#[0-9a-f]{6});/gu;

function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {\n  --account-`);
  expect(start).toBeGreaterThan(-1);
  const block = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries(
    [...block.matchAll(TOKEN)].map(([, name, hex]) => [name, hex])
  );
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string | undefined): number {
  if (hex === undefined || !HEX.test(hex)) {
    throw new Error(`not a colour token: ${hex}`);
  }
  const part = (i: number) => channel(Number.parseInt(hex.slice(i, i + 2), 16));
  return 0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5);
}

function contrast(a: string | undefined, b: string | undefined): number {
  const one = luminance(a);
  const two = luminance(b);
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

const light = tokens(":root");
const dark = { ...light, ...tokens(".dark") };

describe("Plain skin cascade", () => {
  // The skin must win over the shared @barrelsgd/ui globals and their .dark,
  // so its blocks have to come later in the file than every @import.
  const rootAt = css.indexOf(":root {");
  const darkAt = css.indexOf(".dark {");

  it("places the skin :root block after every shared @import", () => {
    expect(rootAt).toBeGreaterThan(-1);
    const imports = [...css.matchAll(/^@import\s.*;$/gmu)];
    expect(imports.length).toBeGreaterThanOrEqual(3);
    for (const match of imports) {
      expect(match.index).toBeLessThan(rootAt);
    }
  });

  it("places .dark after :root so dark values win", () => {
    expect(darkAt).toBeGreaterThan(rootAt);
  });
});

describe("Plain skin tokens", () => {
  it("uses the Plain brand values", () => {
    expect(light).toMatchObject({
      ground: "#ffffff",
      ink: "#111111",
      muted: "#5c5c5c",
      mist: "#f5f5f5",
      line: "#e3e3e3",
      blue: "#0a66ff",
      link: "#0a57d6",
      warning: "#b36b00",
    });
    expect(dark).toMatchObject({
      ground: "#0d0d0f",
      blue: "#4d94ff",
      warning: "#ffb020",
    });
  });

  it("maps the semantic layer onto the account tokens", () => {
    for (const mapping of [
      "--background: var(--account-ground)",
      "--foreground: var(--account-ink)",
      "--primary: var(--account-blue)",
      "--muted-foreground: var(--account-muted)",
      "--ring: var(--account-blue)",
      "--warning: var(--account-warning)",
      "--brand-font-sans: var(--account-font-sans)",
    ]) {
      expect(css).toContain(mapping);
    }
    expect(css).toContain("--font-manrope");
  });

  for (const [mode, t] of [
    ["light", light],
    ["dark", dark],
  ] as const) {
    it(`meets WCAG AA in ${mode}`, () => {
      // Text: 4.5:1.
      for (const ground of [t.ground, t.mist]) {
        expect(contrast(t.ink, ground)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(t.muted, ground)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(t.link, ground)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(t.negative, ground)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(t["on-blue"], t.blue)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t["on-status"], t.negative)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.positive, t.ground)).toBeGreaterThanOrEqual(4.5);
      // Focus ring, field borders and the filled primary: 3:1 (non-text).
      expect(contrast(t.blue, t.ground)).toBeGreaterThanOrEqual(3);
      expect(contrast(t["field-line"], t.ground)).toBeGreaterThanOrEqual(3);
      // Warning meter and warning tiles (non-text, WCAG 1.4.11), on both
      // grounds the meter and tiles sit on.
      for (const ground of [t.ground, t.mist]) {
        expect(contrast(t.warning, ground)).toBeGreaterThanOrEqual(3);
      }
    });
  }
});
