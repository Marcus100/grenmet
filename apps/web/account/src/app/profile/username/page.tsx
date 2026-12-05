import type { Metadata } from "next";
import { AccountPage } from "@/components/account-page";
import { UsernameForm } from "@/components/profile-checklist/username-form";
import { getMyUsernameStatus } from "@/lib/account-username-api";
import { formatDate } from "@/lib/format-date";
import { requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your username" };

/**
 * Choose your username (#2680). The API says which step the person is on: the free
 * first choice, the one fix inside 14 days, or locked. A status that cannot be read
 * throws to the error page, so the form never promises a change the API will refuse.
 */
export default async function ProfileUsernamePage() {
  const session = await requireSession("/profile/username");
  const status = await getMyUsernameStatus(session.accessToken);

  return (
    <AccountPage
      current="profile"
      description="Your username is how other people find and mention you."
      title="Your username"
    >
      {status.state === "locked" ? (
        <p className="max-w-prose text-sm" role="status">
          Your username is <strong>@{status.username}</strong>. It can't be
          changed here any more. Contact Barrels support if you need it changed.
        </p>
      ) : (
        <UsernameForm
          changeAllowedUntil={
            status.change_allowed_until
              ? formatDate(status.change_allowed_until, "America/Grenada")
              : null
          }
          current={status.username}
          state={status.state}
          suggestions={status.suggestions}
        />
      )}
    </AccountPage>
  );
}
