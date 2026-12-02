import type { Metadata } from "next";
import { AccountPage } from "@/components/account-page";
import { PhoneForm } from "@/components/profile-checklist/phone-form";
import { getMyProfile } from "@/lib/account-profile-api";
import { requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Phone number" };

/**
 * The phone editor of "Finish your profile". A profile that cannot be read
 * throws to the error page: an empty field would read as "remove my number".
 */
export default async function ProfilePhonePage() {
  const session = await requireSession("/profile/phone");
  const profile = await getMyProfile(session.accessToken);

  return (
    <AccountPage
      current="profile"
      description="A business can use it to reach you about a booking."
      identity={{ email: session.email, name: session.name }}
      title="Phone number"
    >
      <PhoneForm phone={profile.phone ?? ""} />
    </AccountPage>
  );
}
