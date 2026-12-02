import type { Metadata } from "next";
import { AccountPage } from "@/components/account-page";
import { authPageUrl } from "@/lib/auth-links";
import { describePasswordAge } from "@/lib/security-format";
import { requireSessionDetails } from "@/lib/session";
import { loadSecurity } from "../actions";
import { ChangePasswordForm } from "./change-password-form";

export const metadata: Metadata = { title: "Password — Barrels" };
export const dynamic = "force-dynamic";

export default async function PasswordPage() {
  await requireSessionDetails("/security/password");
  const security = await loadSecurity().catch(() => null);
  return (
    <AccountPage
      current="security"
      description="Changing your password signs you out of every session."
      securitySection="password"
      title="Password"
    >
      {security ? (
        <p className="text-muted-foreground text-sm">
          {describePasswordAge(security.password_changed_at)}
        </p>
      ) : null}
      <ChangePasswordForm
        forgotPasswordHref={authPageUrl("/forgot-password")}
      />
    </AccountPage>
  );
}
