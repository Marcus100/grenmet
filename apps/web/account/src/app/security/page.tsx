import type { Metadata } from "next";
import Link from "next/link";
import { AccountPage } from "@/components/account-page";
import { ReauthNotice } from "@/components/reauth-notice";
import {
  SettingsRow,
  SettingsSection,
  StatusBadge,
} from "@/components/settings-rows";
import { SignInAgainForm } from "@/components/sign-in-again-form";
import { authPageUrl } from "@/lib/auth-links";
import { reportError } from "@/lib/report-error";
import { requireSessionDetails } from "@/lib/session";
import { loadSecurity } from "./actions";
import { EmailChangeSettings } from "./email-change-settings";
import { TwoStepSettings } from "./two-step-settings";

export const metadata: Metadata = { title: "Security — Barrels" };
export const dynamic = "force-dynamic";

const outlineLink =
  "inline-flex min-h-11 items-center rounded-lg border border-border px-3 font-medium text-foreground text-sm transition hover:bg-muted md:min-h-0 md:py-1.5";

type Security = Awaited<ReturnType<typeof loadSecurity>>;

function MfaGuidance({ security }: { readonly security: Security }) {
  return (
    <>
      {security.privileged_mfa_required && (
        <p className="text-muted-foreground text-sm">
          {security.privileged_mfa_enforced
            ? "Two-step verification is required for privileged staff tools."
            : "Prepare for privileged staff access: set up an authenticator and save your recovery codes."}{" "}
          {security.current_session_mfa_verified
            ? "This sign-in completed a two-step challenge."
            : "This sign-in has no two-step challenge. After setup, sign in again with your authenticator or recovery code."}
        </p>
      )}
      {security.privileged_mfa_required &&
      security.totp_enabled &&
      !security.current_session_mfa_verified ? (
        // Every session ends first: a plain /auth/start hand-off would reuse
        // the auth.barrels.gd session that skipped the check (#2366).
        <div className="space-y-2">
          <p className="text-muted-foreground text-sm">
            Signing in again signs you out on every device first, then brings
            you back here.
          </p>
          <SignInAgainForm
            label="Sign in again with your code"
            returnTo="/security"
          />
        </div>
      ) : null}
      {!security.authenticator_storage_ready && (
        <p className="text-destructive text-sm" role="alert">
          Authenticator setup is not available yet. The Barrels team needs to
          finish setting it up.
        </p>
      )}
    </>
  );
}

export default async function SecurityPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSessionDetails("/security");
  const { notice } = await searchParams;
  const security = await loadSecurity().catch((error: unknown) => {
    reportError(error, "account-security");
    return null;
  });

  return (
    <AccountPage
      current="security"
      description="Two-step verification and the ways you can sign in."
      securitySection="security"
      title="Security"
    >
      <ReauthNotice value={notice} />
      {security ? (
        <div className="space-y-10">
          <SettingsSection title="Two-step verification">
            <MfaGuidance security={security} />
            <TwoStepSettings
              enabled={security.totp_enabled}
              hasPassword={security.has_password}
              privileged={security.privileged_mfa_required}
              recoveryCodesRemaining={security.recovery_codes_remaining ?? 0}
              storageReady={security.authenticator_storage_ready ?? false}
            />
          </SettingsSection>

          <SettingsSection title="Sign-in methods">
            <SettingsRow
              action={
                security.email_verified ? null : (
                  <a
                    className={outlineLink}
                    href={authPageUrl("/verify-email")}
                  >
                    Verify
                  </a>
                )
              }
              description="Sign in with a one-time code sent to this address, or with your password."
              title="Email"
            >
              {security.email_verified ? (
                <StatusBadge tone="on">Verified</StatusBadge>
              ) : (
                <StatusBadge tone="off">Not verified</StatusBadge>
              )}
            </SettingsRow>
            <SettingsRow
              action={
                security.password_changed_at ? (
                  <Link className={outlineLink} href="/security/password">
                    Change
                  </Link>
                ) : (
                  <a
                    className={outlineLink}
                    href={authPageUrl("/verify-email")}
                  >
                    Add a password
                  </a>
                )
              }
              description={
                security.password_changed_at
                  ? "Sign in with your email and this password."
                  : "Not set. Add one to sign in without a code. We email a link to set it."
              }
              title="Password"
            >
              {security.password_changed_at ? (
                <StatusBadge tone="on">Set</StatusBadge>
              ) : (
                <StatusBadge tone="off">Not set</StatusBadge>
              )}
            </SettingsRow>
            <SettingsRow
              action={
                security.google_configured && !security.google_linked ? (
                  <a
                    className={outlineLink}
                    href={authPageUrl("/google/start")}
                  >
                    Connect
                  </a>
                ) : null
              }
              description={
                security.google_configured
                  ? "Sign in with the Google account that matches your email."
                  : "Google sign-in isn't available yet."
              }
              title="Google"
            >
              {security.google_linked ? (
                <StatusBadge tone="on">Connected</StatusBadge>
              ) : (
                <StatusBadge tone="off">Not connected</StatusBadge>
              )}
            </SettingsRow>
          </SettingsSection>

          <SettingsSection title="Email address">
            <EmailChangeSettings
              currentEmail={session.user.email}
              hasPassword={security.has_password}
            />
          </SettingsSection>
        </div>
      ) : (
        <p className="text-destructive text-sm" role="alert">
          Security details could not be loaded. Refresh to try again.
        </p>
      )}
    </AccountPage>
  );
}
