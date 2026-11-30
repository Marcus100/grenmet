import { PageHeader } from "@barrelsgd/admin-kit/components/page-header";
import type {
  BookingCalendarFeedStatus,
  MerchantAccountPublic,
} from "@barrelsgd/api-client";
import type { Metadata } from "next";
import { CalendarFeedSection } from "@/components/studio/settings/calendar-feed-section";
import {
  ClosedDaysSection,
  ContactSection,
  HoursSection,
  PaymentsSection,
  PeopleSection,
  ProfileSection,
  ServicesSection,
  SettingsJumpMenu,
  WaitlistSection,
} from "@/components/studio/settings/settings-sections";
import { WipayCard } from "@/components/studio/settings/wipay-card";
import { StudioAlert } from "@/components/studio/studio-alert";
import { CARD } from "@/components/studio/studio-ui";
import { exampleServiceFor } from "@/lib/deposit-rule";
import { reportError } from "@/lib/report-error";
import { requireSession } from "@/lib/session";
import {
  loadClosures,
  loadGallery,
  loadOffersByProvider,
  loadSettings,
  loadTimeOffByProvider,
} from "@/lib/settings-load";
import {
  getCalendarFeedStatus,
  listMerchantAccounts,
  listWaitlist,
} from "@/lib/studio-api";
import {
  canManageBookings,
  DEFAULT_TIMEZONE,
  todayIn,
} from "@/lib/studio-view";
import { wipayAccount, wipayTestNotice } from "@/lib/wipay-account";

export const metadata: Metadata = {
  title: "Settings",
};

interface SettingsPageProps {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ wipay_test?: string | string[] }>;
}

/**
 * The stored WiPay account; null when there is none yet. `unavailable` when the
 * read failed (reported). Only owners and admins are asked: the API refuses members.
 */
async function loadWipay(
  accessToken: string,
  organisationId: string
): Promise<{ account: MerchantAccountPublic | null; unavailable: boolean }> {
  try {
    const list = await listMerchantAccounts(accessToken, organisationId);
    return { account: wipayAccount(list.data), unavailable: false };
  } catch (error) {
    reportError(error, "studio");
    return { account: null, unavailable: true };
  }
}

/**
 * Whether the waitlist is on, read from the waitlist list (the settings read
 * does not carry it). Null without a service, or when the read fails (reported).
 */
async function loadWaitlistEnabled(
  accessToken: string,
  organisationId: string,
  services: { id: string }[],
  zone: string
): Promise<boolean | null> {
  const first = services[0];
  if (!first) {
    return null;
  }
  try {
    const list = await listWaitlist(accessToken, organisationId, {
      serviceId: first.id,
      wantedOn: todayIn(zone),
    });
    return list.enabled;
  } catch (error) {
    reportError(error, "studio");
    return null;
  }
}

/** Null when the status cannot be read; the section then says to reload. */
async function loadCalendarStatus(
  accessToken: string,
  organisationId: string
): Promise<BookingCalendarFeedStatus | null> {
  try {
    return await getCalendarFeedStatus(accessToken, organisationId);
  } catch (error) {
    reportError(error, "studio");
    return null;
  }
}

/**
 * Owners and admins edit the business's booking settings; members see them.
 * Each section has its own form and Save button. Role only decides what is
 * drawn: each action and the API check it again.
 */
export default async function SettingsPage({
  params,
  searchParams,
}: SettingsPageProps) {
  const { orgSlug } = await params;
  const { wipay_test: wipayTest } = await searchParams;
  const here = `/studio/${orgSlug}/settings`;
  const session = await requireSession(here);

  const loaded = await loadSettings(session, orgSlug, here);
  if (!loaded.ok) {
    return (
      <StudioAlert
        backHref={loaded.backHref}
        backLabel={loaded.backLabel}
        failure={loaded.failure}
      />
    );
  }
  const { org, data } = loaded;
  const editable = canManageBookings(org.role);
  const zone = data.profile?.timezone ?? DEFAULT_TIMEZONE;
  const currency = data.profile?.currency ?? "XCD";
  const [timeOff, offers] = await Promise.all([
    loadTimeOffByProvider(session, org.id, data.providers, here),
    loadOffersByProvider(session, org.id, data.providers, here),
  ]);
  const closures = await loadClosures(session, org.id, here, todayIn(zone));
  const gallery = await loadGallery(session, org.id, here);
  // Only owners and admins may read the feed status; members never call it.
  const calendarStatus = editable
    ? await loadCalendarStatus(session.accessToken, org.id)
    : null;
  const wipay = editable
    ? await loadWipay(session.accessToken, org.id)
    : { account: null, unavailable: false };
  const waitlistEnabled = await loadWaitlistEnabled(
    session.accessToken,
    org.id,
    data.services,
    zone
  );

  return (
    <div className="space-y-6">
      <PageHeader
        description={
          editable
            ? "How customers book: your page, services, people and hours. Each section has its own Save button."
            : "You can see these settings. Ask an owner or admin to change them."
        }
        title="Settings"
      />

      <div className={`${CARD} space-y-8`}>
        <SettingsJumpMenu />

        <ProfileSection
          editable={editable}
          gallery={gallery}
          orgSlug={orgSlug}
          profile={data.profile}
          suggestedName={org.name}
          zone={zone}
        />
        <HoursSection
          editable={editable}
          orgSlug={orgSlug}
          providers={data.providers}
          timeOff={timeOff}
          zone={zone}
        />
        <ClosedDaysSection
          closures={closures}
          editable={editable}
          orgSlug={orgSlug}
          today={todayIn(zone)}
          zone={zone}
        />
        <ServicesSection
          currency={currency}
          depositsAvailable={data.deposits_available}
          editable={editable}
          orgSlug={orgSlug}
          profile={data.profile}
          providers={data.providers}
          services={data.services}
        />
        <PeopleSection
          currency={currency}
          editable={editable}
          offers={offers}
          orgSlug={orgSlug}
          providers={data.providers}
          services={data.services}
        />
        <PaymentsSection
          cardPaymentsAvailable={data.card_payments_available ?? false}
          currency={currency}
          depositsAvailable={data.deposits_available}
          editable={editable}
          example={exampleServiceFor(data.services)}
          orgSlug={orgSlug}
          profile={data.profile}
          services={data.services}
          wipay={
            <WipayCard
              account={wipay.account}
              editable={editable}
              orgSlug={orgSlug}
              testNotice={wipayTestNotice(wipayTest)}
              unavailable={wipay.unavailable}
            />
          }
        />
        <WaitlistSection
          editable={editable}
          enabled={waitlistEnabled}
          orgSlug={orgSlug}
        />
        <ContactSection
          editable={editable}
          orgSlug={orgSlug}
          profile={data.profile}
        />
        <CalendarFeedSection
          editable={editable}
          orgSlug={orgSlug}
          status={calendarStatus}
        />
      </div>
    </div>
  );
}
