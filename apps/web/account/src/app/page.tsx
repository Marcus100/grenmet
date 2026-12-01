import type {
  AccountProfilePublic,
  ProfileImagePublic,
  UserPublic,
} from "@barrelsgd/api-client";
import { Button } from "@barrelsgd/ui/components/ui/button";
import { AccountNav } from "@/components/account-nav";
import { ProfileChecklist } from "@/components/profile-checklist/profile-checklist";
import { ProfilePhotoPanel } from "@/components/profile-photo/profile-photo-panel";
import { SettingsRow, SettingsSection } from "@/components/settings-rows";
import { StaffAccess } from "@/components/staff-access";
import { env } from "@/env";
import { getMyProfile } from "@/lib/account-profile-api";
import { getMyUser } from "@/lib/account-user-api";
import { authPageUrl } from "@/lib/auth-links";
import { formatDate } from "@/lib/format-date";
import { fullName, PROFILE_PHOTO_ANCHOR } from "@/lib/profile-checklist";
import { SAVED_NOTICES } from "@/lib/profile-form";
import { getMyProfilePhoto } from "@/lib/profile-photo-api";
import { reportError } from "@/lib/report-error";
import { requireSession } from "@/lib/session";
import { loadSecurity } from "./security/actions";

export const dynamic = "force-dynamic";

interface AccountHomePageProps {
  searchParams?: Promise<{ saved?: string | string[] }>;
}

/** The fixed sentence for `?saved=`; anything else shows nothing. */
function savedNotice(saved: string | string[] | undefined): string | null {
  if (typeof saved !== "string" || !Object.hasOwn(SAVED_NOTICES, saved)) {
    return null;
  }
  return SAVED_NOTICES[saved] ?? null;
}

interface HomeReads {
  emailUnconfirmed: boolean;
  photo: ProfileImagePublic | null;
  photoUnavailable: boolean;
  profile: AccountProfilePublic | null;
  user: UserPublic | null;
}

/**
 * Each read stands on its own: one that cannot be read is reported and does not
 * hide the rest. The address is shown as unconfirmed only when the API says so.
 */
async function readHome(accessToken: string): Promise<HomeReads> {
  const [profileRead, photoRead, userRead, securityRead] =
    await Promise.allSettled([
      getMyProfile(accessToken),
      getMyProfilePhoto(accessToken),
      getMyUser(accessToken),
      loadSecurity(),
    ]);

  if (profileRead.status === "rejected") {
    reportError(profileRead.reason, "account-profile");
  }
  if (photoRead.status === "rejected") {
    reportError(photoRead.reason, "account-profile-photo");
  }
  if (userRead.status === "rejected") {
    reportError(userRead.reason, "account-user");
  }
  if (securityRead.status === "rejected") {
    reportError(securityRead.reason, "account-notices");
  }

  return {
    emailUnconfirmed:
      securityRead.status === "fulfilled" &&
      securityRead.value.email_verified === false,
    photo: photoRead.status === "fulfilled" ? photoRead.value : null,
    photoUnavailable: photoRead.status === "rejected",
    profile: profileRead.status === "fulfilled" ? profileRead.value : null,
    user: userRead.status === "fulfilled" ? userRead.value : null,
  };
}

/** Account facts that are not on the checklist: username, member since, and the staff request or note. */
function AccountDetails({
  email,
  user,
}: {
  readonly email: string;
  readonly user: UserPublic;
}) {
  // Staff accounts (approved) manage their name in GAA Admin so HR records match.
  const isStaff = !user.registration_pending;
  return (
    <>
      <SettingsSection title="Details">
        <SettingsRow description={email} title="Email" />
        <SettingsRow
          description={user.username ? `@${user.username}` : "Not set"}
          title="Username"
        />
        <SettingsRow
          description={formatDate(user.created_at)}
          title="Member since"
        />
      </SettingsSection>
      {isStaff ? (
        <p className="text-muted-foreground text-sm">
          Your name and username are managed in GAA Admin so HR records stay in
          step.
          {env.ADMIN_APP_URL ? (
            <>
              {" "}
              <a className="underline" href={env.ADMIN_APP_URL}>
                Open GAA Admin
              </a>
              .
            </>
          ) : null}
        </p>
      ) : (
        <StaffAccess requestedAt={user.staff_access_requested_at ?? null} />
      )}
    </>
  );
}

/**
 * The signed-in person's account home (ADR-0057): who they are, whether the
 * email is confirmed, the "Finish your profile" checklist, the profile photo,
 * the account details and the staff request.
 */
export default async function AccountHomePage({
  searchParams,
}: AccountHomePageProps = {}) {
  const session = await requireSession("/");
  const notice = savedNotice((await searchParams)?.saved);
  const reads = await readHome(session.accessToken);
  const { profile, photo, photoUnavailable, user } = reads;

  // A name the sign-up made up is not shown as the person's name.
  let name = session.name;
  if (profile) name = profile.name_is_placeholder ? null : fullName(profile);

  return (
    <main
      className="mx-auto flex w-full max-w-3xl flex-col gap-8 p-6"
      id="main-content"
    >
      <AccountNav current="profile" />
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <p className="text-muted-foreground text-sm font-medium">
            Barrels account
          </p>
          <h1 className="truncate text-2xl font-semibold tracking-tight">
            {name ?? session.email}
          </h1>
          <p className="text-muted-foreground break-all">{session.email}</p>
        </div>
        <form action="/auth/logout" method="post">
          <Button type="submit" variant="outline">
            Sign out of this app
          </Button>
        </form>
      </header>

      {notice ? (
        <p className="text-sm font-medium" role="status">
          {notice}
        </p>
      ) : null}

      {reads.emailUnconfirmed ? (
        <div
          className="border-border bg-muted text-foreground flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm"
          role="status"
        >
          <span>Confirm your email address to keep your account secure.</span>
          <a
            className="inline-flex min-h-11 items-center font-medium underline underline-offset-4 md:min-h-0"
            href={authPageUrl("/verify-email")}
          >
            Send a confirmation link
          </a>
        </div>
      ) : null}

      {profile ? (
        <ProfileChecklist
          hasPhoto={photoUnavailable ? null : photo !== null}
          profile={profile}
        />
      ) : (
        <section
          aria-labelledby="profile-checklist-heading"
          className="space-y-2"
        >
          <h2 className="text-lg font-semibold" id="profile-checklist-heading">
            Finish your profile
          </h2>
          <p className="text-muted-foreground text-sm" role="alert">
            We could not load your profile just now. Refresh the page to try
            again.
          </p>
        </section>
      )}

      <section
        aria-labelledby="profile-heading"
        className="scroll-mt-4 space-y-4"
        id={PROFILE_PHOTO_ANCHOR}
      >
        <h2 className="text-lg font-semibold" id="profile-heading">
          Profile photo
        </h2>
        {photoUnavailable ? (
          <p className="text-muted-foreground text-sm" role="alert">
            We could not check your current photo just now. Refresh the page to
            try again.
          </p>
        ) : null}
        <ProfilePhotoPanel
          email={session.email}
          initialPhoto={photo}
          name={name}
        />
      </section>

      {user ? <AccountDetails email={session.email} user={user} /> : null}
    </main>
  );
}
