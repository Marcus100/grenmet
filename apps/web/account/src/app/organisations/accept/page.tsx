import type { Metadata } from "next";
import { AccountPage } from "@/components/account-page";
import { primaryButtonClass, textLinkClass } from "@/components/form-styles";
import { readQueryParam } from "@/lib/query-param";
import { requireSession } from "@/lib/session";
import { acceptInvitation } from "../actions";

export const metadata: Metadata = {
  referrer: "no-referrer",
  title: "Accept invitation — Barrels",
};
export const dynamic = "force-dynamic";

const NOTICES: Readonly<Record<string, string>> = {
  failed: "That didn't work. Try again, or ask the person who invited you.",
  invalid:
    "This invitation is invalid or has expired. Ask the person who invited you to send a new one.",
  "wrong-email":
    "This invitation was sent to a different email address. Sign in with the address it was sent to.",
};

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * The emailed link lands here with `?token=`. Reading the page never accepts:
 * the signed-in person confirms, and the token travels in the POST body.
 */
export default async function AcceptInvitationPage({
  searchParams,
}: PageProps) {
  const params = await searchParams;
  const token = readQueryParam(params.token);
  const noticeCode = readQueryParam(params.notice) ?? "";
  const notice = Object.hasOwn(NOTICES, noticeCode)
    ? NOTICES[noticeCode]
    : undefined;

  // Sign in first, then come back to this exact link.
  await requireSession(
    token
      ? `/organisations/accept?${new URLSearchParams({ token })}`
      : "/organisations"
  );

  return (
    <AccountPage
      current="organisations"
      description={
        token
          ? "Accept the invitation to join the organisation you were invited to."
          : "Open the link from your invitation email to accept it."
      }
      title="Join an organisation"
    >
      {notice ? (
        <p className="text-muted-foreground text-sm" role="alert">
          {notice}
        </p>
      ) : null}
      {token ? (
        <form action={acceptInvitation} className="max-w-xs space-y-4">
          <input name="token" type="hidden" value={token} />
          <button className={primaryButtonClass} type="submit">
            Accept invitation
          </button>
        </form>
      ) : null}
      <p>
        <a className={textLinkClass} href="/organisations">
          Your organisations
        </a>
      </p>
    </AccountPage>
  );
}
