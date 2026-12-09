import { randomBytes } from "node:crypto";

/**
 * Unique test data (names, emails, slugs) that carries a run id, so a rerun
 * against the same database never collides and a leftover row is traceable to
 * the run that made it. This file imports nothing from the kit or Playwright.
 */

export interface DataFactory {
  /** "<label>-<run>-<n>@example.com": a valid, never-delivered address. */
  email: (label?: string) => string;
  /** "Jane Doe e2e-<run>-1": a readable name, unique per call. */
  name: (label?: string) => string;
  readonly runId: string;
  /** "<label>-<run>-<n>": lowercase letters, digits and hyphens only. */
  slug: (label?: string) => string;
}

function clean(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return slug === "" ? "e2e" : slug;
}

/** A run id that differs for every process, and for every CI run when set. */
export function newRunId(env: Record<string, string | undefined>): string {
  const random = randomBytes(3).toString("hex");
  const ci = env.E2E_RUN_ID || env.GITHUB_RUN_ID;
  return ci ? `${clean(ci)}-${random}` : `${Date.now().toString(36)}${random}`;
}

export function createDataFactory(runId: string): DataFactory {
  let counter = 0;
  const next = () => {
    counter += 1;
    return `${clean(runId)}-${counter}`;
  };
  return {
    runId,
    name: (label = "Test person") => `${label} e2e-${next()}`,
    email: (label = "e2e") => `${clean(label)}-${next()}@example.com`,
    slug: (label = "e2e") => `${clean(label)}-${next()}`,
  };
}
