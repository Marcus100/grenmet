import { redirect } from "next/navigation";
import { AuthHeading, AuthShell } from "@/components/auth-shell";
import { GoogleConfirm } from "./sign-in";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ mfa?: string }>;
}) {
  const params = await searchParams;
  // The page only asks for the authenticator code; with no code to ask for, go home.
  if (params.mfa !== "1") redirect("/");
  return (
    <AuthShell>
      <AuthHeading title="Enter your authenticator code" />
      <GoogleConfirm requiresTotp />
    </AuthShell>
  );
}
