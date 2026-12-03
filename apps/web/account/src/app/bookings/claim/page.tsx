import { isAuthApiError } from "@barrelsgd/auth";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AccountPage } from "@/components/account-page";
import { errorBoxClass, textLinkClass } from "@/components/form-styles";
import { authPageUrl } from "@/lib/auth-links";
import {
  EMAIL_VERIFICATION_REQUIRED_CODE,
  RATE_LIMITED_MESSAGE,
  UNVERIFIED_MESSAGE,
} from "@/lib/claim-bookings";
import { getClaimableBookings } from "@/lib/claim-bookings-api";
import { requireSession } from "@/lib/session";
import { signInPath } from "@/lib/sign-in-path";
import { ClaimForm } from "./claim-form";

export const metadata: Metadata = { title: "Claim your past bookings" };
export const dynamic = "force-dynamic";

const PATH = "/bookings/claim";

function Explainer() {
  return (
    <p className="text-muted-foreground text-sm leading-6">
      Claiming adds a booking you made as a guest to your account, so it shows
      in My bookings. A booking can be claimed when it was made with an email
      address you have verified on your account. It is never matched by name or
      phone number.
    </p>
  );
}

/**
 * Claim past guest bookings (ADR-0058 decision 1, #2225). Lists bookings made
 * with the person's verified email that no account holds yet. An unverified
 * email (403) and a rate limit (429) are explained inline; a 401 goes to
 * sign-in; any other failure throws to `error.tsx`.
 */
export default async function ClaimBookingsPage() {
  const session = await requireSession(PATH);
  let notice: "rate_limited" | "unverified" | null = null;
  let bookings: Awaited<ReturnType<typeof getClaimableBookings>>["data"] = [];
  let total = 0;
  try {
    const list = await getClaimableBookings(session.accessToken);
    bookings = list.data;
    total = list.count;
  } catch (error) {
    if (!isAuthApiError(error)) throw error;
    if (error.status === 401) {
      redirect(signInPath(PATH, { expired: true }));
    }
    if (
      error.status === 403 &&
      error.code === EMAIL_VERIFICATION_REQUIRED_CODE
    ) {
      notice = "unverified";
    } else if (error.status === 429) {
      notice = "rate_limited";
    } else {
      throw error;
    }
  }

  return (
    <AccountPage
      current="bookings"
      description="Bookings you made as a guest with your verified email address."
      title="Claim your past bookings"
    >
      <Explainer />
      {notice === "unverified" ? (
        <div className={`${errorBoxClass} space-y-2`} role="alert">
          <p>{UNVERIFIED_MESSAGE}</p>
          <a className={textLinkClass} href={authPageUrl("/verify-email")}>
            Verify your email address
          </a>
        </div>
      ) : null}
      {notice === "rate_limited" ? (
        <div className={errorBoxClass} role="alert">
          {RATE_LIMITED_MESSAGE}
        </div>
      ) : null}
      {notice === null && bookings.length === 0 ? (
        <div className="bg-muted/40 space-y-1 rounded-md p-4">
          <p className="font-medium">Nothing to claim</p>
          <p className="text-muted-foreground text-sm">
            A booking becomes claimable when you booked as a guest with an email
            address that is now verified on your account, and no account holds
            it yet. Bookings you made while signed in are already in My
            bookings.
          </p>
        </div>
      ) : null}
      {bookings.length > 0 ? (
        <ClaimForm
          bookings={bookings}
          total={total}
          verifyEmailUrl={authPageUrl("/verify-email")}
        />
      ) : null}
      <Link className={textLinkClass} href="/bookings">
        Back to My bookings
      </Link>
    </AccountPage>
  );
}
