import { describe, expect, it } from "vitest";
import { APP_AUDIENCES, publicApps } from "./app-catalogue";
import { LAUNCHER_APPS, launcherKeyForAuthKey } from "./app-launcher";
import { appStatus } from "./app-status";

describe("catalogue fields (ADR-0072 decision 4)", () => {
  it("gives every listed app a non-empty set of audiences with no repeats", () => {
    for (const app of publicApps()) {
      expect(app.audiences.length, app.id).toBeGreaterThan(0);
      expect(new Set(app.audiences).size, app.id).toBe(app.audiences.length);
      for (const audience of app.audiences) {
        expect(APP_AUDIENCES, app.id).toContain(audience);
      }
    }
  });

  it("installs every listed app as open or pwa, published by Barrels", () => {
    for (const app of publicApps()) {
      expect(["open", "pwa"], app.id).toContain(app.install);
      expect(app.publisher, app.id).toBe("barrels");
    }
  });

  it("keeps kind and install in step where kind is set", () => {
    for (const app of publicApps()) {
      if (app.kind !== undefined) {
        expect(app.kind === "pwa", app.id).toBe(app.install === "pwa");
      }
    }
  });

  it("gives each registry key to one catalogue entry only", () => {
    const keys = publicApps()
      .map((app) => app.authKey)
      .filter((key): key is string => key !== undefined);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("maps the shop-keeper id to its registry key shopkeeper", () => {
    expect(publicApps().find((app) => app.id === "shop-keeper")?.authKey).toBe(
      "shopkeeper"
    );
  });
});

describe("launcher keys by catalogue id", () => {
  it("maps a registry key to the launcher key through authKey", () => {
    expect(launcherKeyForAuthKey("events")).toBe("events");
    expect(launcherKeyForAuthKey("account")).toBe("account");
  });

  it("gives no tile to a listed app that has no launcher entry", () => {
    expect(launcherKeyForAuthKey("shopkeeper")).toBeUndefined();
  });

  it("keeps a staff tool with no catalogue entry under its registry key", () => {
    expect(launcherKeyForAuthKey("gmsdash")).toBe("gmsdash");
    expect(launcherKeyForAuthKey("not-an-app")).toBeUndefined();
  });

  it("keys every launcher entry by its catalogue id or as a staff tool", () => {
    for (const [key, meta] of Object.entries(LAUNCHER_APPS)) {
      expect(appStatus(key) !== undefined || meta.staff, key).toBe(true);
    }
  });
});
