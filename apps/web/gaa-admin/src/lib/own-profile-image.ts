import { profileImagePublicSchema } from "@barrelsgd/api-client";
import { profileImageUrl } from "@/lib/profile-image";

type FetchMyPhoto = (
  path: string,
  parser: typeof profileImagePublicSchema,
  init: { method: "GET"; accessToken: string }
) => Promise<unknown>;

/**
 * Avatar link for the signed-in person, or undefined when they have no photo
 * (#2634). Asks the API on the server first, so the browser never requests a
 * photo that answers 404; any failure just shows the initials fallback and
 * never blocks the page.
 */
export async function ownProfileImageUrl(
  userId: string,
  accessToken: string,
  fetchMyPhoto: FetchMyPhoto
): Promise<string | undefined> {
  try {
    await fetchMyPhoto("/profile-images/me", profileImagePublicSchema, {
      method: "GET",
      accessToken,
    });
  } catch {
    return undefined;
  }
  return profileImageUrl(userId);
}
