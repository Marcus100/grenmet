import { PageHeader } from "@barrelsgd/admin-kit/components/page-header";
import type { Metadata } from "next";
import Link from "next/link";
import { PeopleSection } from "@/components/studio/settings/settings-sections";
import { StudioAlert } from "@/components/studio/studio-alert";
import { CARD, SECONDARY_ACTION } from "@/components/studio/studio-ui";
import { requireSession } from "@/lib/session";
import {
  loadExternalCalendars,
  loadOffersByProvider,
  loadSettings,
} from "@/lib/settings-load";
import { canManageBookings, DEFAULT_TIMEZONE } from "@/lib/studio-view";

export const metadata: Metadata = {
  title: "People",
};

interface PeoplePageProps {
  params: Promise<{ orgSlug: string }>;
}

/** The people (or chairs, bays, rooms) who do the work: the same section as Settings. */
export default async function PeoplePage({ params }: PeoplePageProps) {
  const { orgSlug } = await params;
  const here = `/studio/${orgSlug}/people`;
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
  const currency = data.profile?.currency ?? "XCD";
  const [offers, calendars] = await Promise.all([
    loadOffersByProvider(session, org.id, data.providers, here),
    loadExternalCalendars(session, org.id, here),
  ]);
  const zone = data.profile?.timezone ?? DEFAULT_TIMEZONE;

  return (
    <div className="space-y-6">
      <PageHeader
        actions={
          <Link
            className={SECONDARY_ACTION}
            href={{ pathname: `/studio/${orgSlug}/settings` }}
          >
            Business settings
          </Link>
        }
        title="People"
      />
      <div className={CARD}>
        <PeopleSection
          calendars={calendars}
          currency={currency}
          editable={canManageBookings(org.role)}
          offers={offers}
          orgSlug={orgSlug}
          providers={data.providers}
          services={data.services}
          zone={zone}
        />
      </div>
    </div>
  );
}
