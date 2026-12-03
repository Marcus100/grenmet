import { describe, expect, it } from "vitest";
import * as catalogueModule from "./app-catalogue";
import {
  APP_CATEGORIES,
  appById,
  appsInCategory,
  comingSoonApps,
  liveApps,
  publicApps,
} from "./app-catalogue";
import * as statusModule from "./app-status";
import { APP_STATUS, appStatus, type PublicAppId } from "./app-status";

// Counted from the owner's 60 choice files of 3 Dec 2026 (#2475).
const PICKED = { hidden: 25, live: 13, soon: 22, total: 60 } as const;

const HTTPS_HOST = /^https:\/\/[a-z.]+$/u;

const APP_CATALOGUE_IDS = Object.keys(APP_STATUS);

const HIDDEN_IDS = APP_CATALOGUE_IDS.filter((id) => appStatus(id) === "hidden");

describe("app catalogue", () => {
  it("holds every picked app once", () => {
    expect(APP_CATALOGUE_IDS).toHaveLength(PICKED.total);
    expect(new Set(APP_CATALOGUE_IDS).size).toBe(PICKED.total);
  });

  it("gives every id a status", () => {
    for (const id of APP_CATALOGUE_IDS) {
      expect(["live", "soon", "hidden"], id).toContain(appStatus(id));
    }
    expect(appStatus("not-an-app")).toBeUndefined();
  });

  it("matches the owner's counts", () => {
    expect(liveApps()).toHaveLength(PICKED.live);
    expect(comingSoonApps()).toHaveLength(PICKED.soon);
    expect(HIDDEN_IDS).toHaveLength(PICKED.hidden);
    expect(publicApps()).toHaveLength(PICKED.live + PICKED.soon);
  });

  it("never returns a hidden app from a public selector", () => {
    const listed = new Set<string>([
      ...publicApps().map((app) => app.id),
      ...liveApps().map((app) => app.id),
      ...comingSoonApps().map((app) => app.id),
      ...APP_CATEGORIES.flatMap((c) => appsInCategory(c.id)).map((a) => a.id),
    ]);
    for (const id of HIDDEN_IDS) {
      expect(listed.has(id), id).toBe(false);
      expect(appById(id), id).toBeUndefined();
    }
  });

  it("keeps the staff consoles out of the public list", () => {
    expect(appStatus("barrels-admin")).toBe("hidden");
    expect(appById("barrels-admin")).toBeUndefined();
    expect(appById("gaa-admin")).toBeUndefined();
  });

  it("exports nothing about a hidden app beyond its id and status", () => {
    // Every exported value, and what every exported selector returns.
    const reachable: unknown[] = [];
    for (const module of [catalogueModule, statusModule]) {
      for (const value of Object.values(module)) {
        reachable.push(value);
      }
    }
    reachable.push(publicApps(), liveApps(), comingSoonApps());
    for (const category of APP_CATEGORIES) {
      reachable.push(appsInCategory(category.id));
    }
    for (const id of APP_CATALOGUE_IDS) {
      reachable.push(appById(id));
    }
    const hidden = new Set(HIDDEN_IDS);
    const records = JSON.parse(
      JSON.stringify(reachable, (_key, value) =>
        typeof value === "function" ? undefined : value
      )
    ) as unknown[];
    const seen: Record<string, unknown>[] = [];
    const walk = (node: unknown) => {
      if (Array.isArray(node)) {
        node.forEach(walk);
      } else if (node !== null && typeof node === "object") {
        seen.push(node as Record<string, unknown>);
        Object.values(node).forEach(walk);
      }
    };
    walk(records);
    expect(seen.length).toBeGreaterThan(PICKED.live + PICKED.soon);
    for (const record of seen) {
      if (typeof record.id === "string" && hidden.has(record.id)) {
        expect.fail(`a record is exported for hidden app ${record.id}`);
      }
    }
    // The status map is the only place a hidden id appears, as a bare string.
    for (const id of HIDDEN_IDS) {
      expect(APP_STATUS[id as keyof typeof APP_STATUS], id).toBe("hidden");
    }
  });

  it("cannot type a hidden id as one that carries details", () => {
    const listed: PublicAppId = "bookings";
    // @ts-expect-error a hidden app is not a public id, so it can have no entry
    const hidden: PublicAppId = "barrels-admin";
    expect(appById(listed)).toBeDefined();
    expect(appById(hidden)).toBeUndefined();
  });

  it("splits the public apps into live and coming soon", () => {
    expect(liveApps().every((app) => app.status === "live")).toBe(true);
    expect(comingSoonApps().every((app) => app.status === "soon")).toBe(true);
  });

  it("finds a public app by id", () => {
    expect(appById("bookings")?.name).toBe("Bookings");
    expect(appById("hr")?.status).toBe("soon");
    expect(appById("not-an-app")).toBeUndefined();
  });

  it("puts every public app in exactly one known category", () => {
    const byCategory = APP_CATEGORIES.flatMap((c) => appsInCategory(c.id));
    expect(byCategory).toHaveLength(publicApps().length);
    expect(new Set(byCategory.map((app) => app.id)).size).toBe(
      publicApps().length
    );
    expect(appsInCategory("events").map((app) => app.id)).toEqual([
      "events",
      "printix",
    ]);
  });

  it("gives an address only to live apps, over https", () => {
    for (const app of publicApps()) {
      if (app.status === "soon") {
        expect(app.url, app.id).toBeUndefined();
      } else if (app.url) {
        expect(app.url, app.id).toMatch(HTTPS_HOST);
      }
    }
  });

  it("marks the Printix scanner as a phone app", () => {
    expect(appById("printix")?.kind).toBe("pwa");
    expect(appById("printix")?.url).toBe("https://scan.barrels.gd");
  });

  it("never carries an empty name or summary", () => {
    for (const app of publicApps()) {
      expect(app.name.trim(), app.id).not.toBe("");
      if (app.summary !== undefined) {
        expect(app.summary.trim(), app.id).not.toBe("");
      }
    }
  });
});
