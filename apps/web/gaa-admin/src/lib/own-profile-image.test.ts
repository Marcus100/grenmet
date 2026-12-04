import { describe, expect, it, vi } from "vitest";
import { ownProfileImageUrl } from "./own-profile-image";

describe("ownProfileImageUrl", () => {
  it("links the photo when the person has one", async () => {
    const fetchMyPhoto = vi.fn().mockResolvedValue({ user_id: "u1" });
    await expect(
      ownProfileImageUrl("u1", "access-token-test-01", fetchMyPhoto)
    ).resolves.toBe("/api/v1/profile-images/org/u1?size=64");
    expect(fetchMyPhoto).toHaveBeenCalledWith(
      "/profile-images/me",
      expect.anything(),
      { method: "GET", accessToken: "access-token-test-01" }
    );
  });

  it("asks for no image when the person has no photo (404)", async () => {
    const fetchMyPhoto = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error("Not found"), { status: 404 })
      );
    await expect(
      ownProfileImageUrl("u1", "access-token-test-01", fetchMyPhoto)
    ).resolves.toBeUndefined();
  });
});
