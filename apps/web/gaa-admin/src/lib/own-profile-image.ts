import { profileImagePublicSchema } from "@barrelsgd/api-client";
import { profileImageUrl } from "@/lib/profile-image";

/** Longest wait for the photo lookup before showing initials (#2634). */
export const PHOTO_LOOKUP_TIMEOUT_MS = 1500;

export type FetchMyPhoto = (
  path: string,
  parser: typeof profileImagePublicSchema,
  init: { method: "GET"; accessToken: string; signal: AbortSignal }
) => Promise<unknown>;

interface OwnProfileImageDeps {
  readonly fetchMyPhoto: FetchMyPhoto;
  readonly report: (error: unknown, area: string) => void;
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    error.status === 404
  );
}

/**
 * Avatar link for the signed-in person, or undefined when they have no photo
 * (#2634). Asks the API on the server first, so the browser never requests a
 * photo that answers 404. Never rejects: a 404 is normal, any other failure
 * (including the timeout) is reported and only hides the photo.
 */
export async function ownProfileImageUrl(
  userId: string,
  accessToken: string,
  { fetchMyPhoto, report }: OwnProfileImageDeps
): Promise<string | undefined> {
  try {
    await fetchMyPhoto("/profile-images/me", profileImagePublicSchema, {
      method: "GET",
      accessToken,
      signal: AbortSignal.timeout(PHOTO_LOOKUP_TIMEOUT_MS),
    });
  } catch (error) {
    if (!isNotFound(error)) {
      report(error, "profile-image");
    }
    return undefined;
  }
  return profileImageUrl(userId);
}
