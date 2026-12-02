import type { Metadata } from "next";
import { AccountPage } from "@/components/account-page";
import {
  SettingsRow,
  SettingsSection,
  StatusBadge,
} from "@/components/settings-rows";
import { env } from "@/env";
import { listMyTickets } from "@/lib/account-rewards";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Tickets — Barrels" };
export const dynamic = "force-dynamic";

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Grenada",
  });
}

export default async function TicketsPage() {
  const session = await requireSession("/tickets");
  const tickets = await listMyTickets(session.accessToken);
  // The Events link is shown only when the deployment names the Events app.
  const eventsHref = env.EVENTS_APP_URL ?? null;

  return (
    <AccountPage
      current="tickets"
      description="Your tickets from Barrels Events. Open Events to show a ticket's QR code at the door or to cancel one."
      title="Tickets"
    >
      <SettingsSection title="Your tickets">
        {tickets.length === 0 ? (
          <p className="text-muted-foreground py-5 text-sm">
            You have no tickets yet.
            {eventsHref ? (
              <>
                {" "}
                <a className="underline" href={eventsHref}>
                  Find an event
                </a>
                .
              </>
            ) : null}
          </p>
        ) : null}
        {tickets.map((ticket) => (
          <SettingsRow
            description={`${when(ticket.starts_at)} · ${ticket.venue}`}
            key={ticket.id}
            title={ticket.listing_title}
          >
            <div className="flex flex-wrap gap-2">
              <StatusBadge tone="neutral">{ticket.tier_name}</StatusBadge>
              {ticket.admitted_at ? (
                <StatusBadge tone="on">Admitted</StatusBadge>
              ) : null}
              {ticket.status === "cancelled" ? (
                <StatusBadge tone="off">Cancelled</StatusBadge>
              ) : null}
            </div>
          </SettingsRow>
        ))}
      </SettingsSection>
    </AccountPage>
  );
}
