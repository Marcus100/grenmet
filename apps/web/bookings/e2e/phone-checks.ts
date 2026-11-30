import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

// Explicit checks for a phone-sized customer (375 px, docs/design/bookings.md).
// axe finds only part of WCAG; these cover the rest of the BK-29 list: target
// size, sideways scroll, and where focus lands after a step changes.

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/** Every WCAG 2.1 A/AA violation axe reports on the page, one line each. */
export async function wcagViolations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  return results.violations.map(
    (violation) =>
      `${violation.id} (${violation.impact}): ${violation.help}, ${violation.nodes.length} element(s), e.g. ${violation.nodes[0]?.target.join(" ")}`
  );
}

/** Fails unless the page fits the viewport width (no sideways scroll). */
export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const widths = await page.evaluate(() => ({
    scroll: document.scrollingElement?.scrollWidth ?? 0,
    viewport: window.innerWidth,
  }));
  expect(widths.scroll, "page scroll width").toBeLessThanOrEqual(
    widths.viewport
  );
}

/** The element whose size is the touch target: a native choice's label, else the control. */
function touchTargetOf(control: HTMLElement): HTMLElement {
  const isNativeChoice =
    control instanceof HTMLInputElement &&
    (control.type === "radio" || control.type === "checkbox");
  return isNativeChoice ? (control.closest("label") ?? control) : control;
}

/**
 * The box a finger meets. An inline label (a time chip) has a line box, not
 * the 44 px control inside it: measure the control.
 */
function measuredBox(target: HTMLElement): DOMRect {
  const inline = getComputedStyle(target).display === "inline";
  const first = target.firstElementChild;
  const measured = inline && first instanceof HTMLElement ? first : target;
  return measured.getBoundingClientRect();
}

/**
 * Visible controls smaller than 44 px in either direction, as short labels.
 * A native radio or checkbox is measured by its label (the visible target);
 * screen-reader-only text is skipped.
 */
export function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const MIN_PX = 44;
    const selector = [
      "a[href]",
      "button",
      "summary",
      "select",
      "textarea",
      "input:not([type=hidden])",
      "[role=button]",
    ].join(",");
    const seen = new Set<HTMLElement>();
    const small: string[] = [];
    for (const control of document.querySelectorAll<HTMLElement>(selector)) {
      const target = touchTargetOf(control);
      if (control.closest(".book-sr-only") || seen.has(target)) {
        continue;
      }
      seen.add(target);
      if (getComputedStyle(target).visibility === "hidden") {
        continue;
      }
      const box = measuredBox(target);
      if (box.width === 0 || box.height === 0) {
        continue;
      }
      if (box.width < MIN_PX || box.height < MIN_PX) {
        const label = (
          target.getAttribute("aria-label") ??
          target.textContent ??
          ""
        )
          .replace(/\s+/gu, " ")
          .trim()
          .slice(0, 40);
        small.push(
          `${target.tagName.toLowerCase()} "${label}" ${Math.round(box.width)}x${Math.round(box.height)}`
        );
      }
    }
    return small;
  });
}

/** The text of the element that has keyboard focus, trimmed. */
export function focusedText(page: Page): Promise<string> {
  return page.evaluate(() => document.activeElement?.textContent?.trim() ?? "");
}
