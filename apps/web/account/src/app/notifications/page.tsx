import type { NotificationPreferencePublic } from "@barrelsgd/api-client";
import { isAuthApiError } from "@barrelsgd/auth";
import type { Metadata } from "next";
import Link from "next/link";
import { AccountPage } from "@/components/account-page";
import { textLinkClass } from "@/components/form-styles";
import { NotificationPreferencesPanel } from "@/components/notification-preferences/notification-preferences-panel";
import { getMyNotificationPreferences } from "@/lib/notification-preferences-api";
import { reportError } from "@/lib/report-error";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Notification preferences" };
export const dynamic = "force-dynamic";

const RETURN_TO = "/notifications";

type Load =
  | { ok: true; preferences: NotificationPreferencePublic[] }
  | { ok: false; reason: "refused" | "failed" };

/**
 * The person's choices. A 4xx (an ended session, or staff without their
 * authenticator) is shown with a way to sign in again and not reported;
 * anything else is reported.
 */
async function load(accessToken: string): Promise<Load> {
  try {
    return {
      ok: true,
      preferences: await getMyNotificationPreferences(accessToken),
    };
  } catch (error) {
    if (isAuthApiError(error) && error.status >= 400 && error.status < 500) {
      return { ok: false, reason: "refused" };
    }
    reportError(error, "account-notification-preferences");
    return { ok: false, reason: "failed" };
  }
}

export default async function NotificationPreferencesPage() {
  const session = await requireSession(RETURN_TO);
  const result = await load(session.accessToken);
  return (
    <AccountPage
      current="profile"
      description="Choose, for each notification, whether it appears under the bell in Barrels apps, in your email, or both. Changes save as soon as you switch them."
      title="Notification preferences"
    >
      {result.ok ? (
        <NotificationPreferencesPanel initialPreferences={result.preferences} />
      ) : (
        <div className="space-y-2 text-sm" role="alert">
          <p>
            {result.reason === "refused"
              ? "Your notification preferences could not be opened with this sign-in."
              : "Your notification preferences could not be loaded. Try again in a moment."}
          </p>
          {result.reason === "refused" ? (
            <Link
              className={textLinkClass}
              href={`/auth/start?${new URLSearchParams({ returnTo: RETURN_TO })}`}
              prefetch={false}
            >
              Sign in again
            </Link>
          ) : null}
        </div>
      )}
      <p className="text-muted-foreground text-sm">
        Sign-in codes and messages about your account&apos;s security are not
        listed here: they are always sent.
      </p>
    </AccountPage>
  );
}
