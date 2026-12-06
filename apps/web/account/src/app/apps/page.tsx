import { readSessionCookie } from "@barrelsgd/auth/server";
import type { Metadata } from "next";
import { AccountPage } from "@/components/account-page";
import {
  APPS_DESCRIPTION,
  AppTile,
  SHELF_GRID,
} from "@/components/app-gallery/app-tile";
import { accountAppUrls } from "@/lib/account-app-urls";
import { listAccountApps } from "@/lib/account-apps";
import { type GalleryAccountApp, galleryTile } from "@/lib/app-gallery";
import { getAuthConfig } from "@/lib/auth-config";
import { requireSession } from "@/lib/session";
import { joinAppFromAccount, leaveAppFromAccount } from "./actions";

export const metadata: Metadata = { title: "Apps — Barrels" };
export const dynamic = "force-dynamic";

const NOTICES: Readonly<Record<string, string>> = {
  failed: "That didn't work. Try again, or ask the team if it keeps happening.",
  joined: "You joined the app.",
  requested: "Request sent. You can sign in once an administrator approves it.",
  left: "You left the app and signed out of it. Your other apps are unchanged.",
  "left-still":
    "You left the app, but an administrator still gives you access through a role.",
};

const ACTIONS = { join: joinAppFromAccount, leave: leaveAppFromAccount };

/** One shelf of tiles. It always renders: an empty one says so in a line. */
function Shelf({
  apps,
  empty,
  id,
  title,
}: {
  readonly apps: readonly GalleryAccountApp[];
  readonly empty: string;
  readonly id: string;
  readonly title: string;
}) {
  const urls = accountAppUrls();
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 className="text-foreground text-lg font-semibold" id={id}>
        {title}
      </h2>
      {apps.length > 0 ? (
        <ul className={SHELF_GRID}>
          {apps.map((app) => (
            <AppTile
              actions={ACTIONS}
              app={app}
              key={app.key}
              tile={galleryTile(app, urls)}
            />
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground text-sm">{empty}</p>
      )}
    </section>
  );
}

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function AppsPage({ searchParams }: PageProps) {
  await requireSession("/apps");
  const token = await readSessionCookie(getAuthConfig());
  const apps = token ? await listAccountApps(token) : [];
  // Fixed codes only: an unknown notice shows nothing and is never echoed.
  const noticeParam = (await searchParams).notice;
  const noticeCode = typeof noticeParam === "string" ? noticeParam : "";
  const notice = Object.hasOwn(NOTICES, noticeCode)
    ? NOTICES[noticeCode]
    : undefined;

  return (
    <AccountPage current="apps" description={APPS_DESCRIPTION} title="Apps">
      {notice ? (
        <p className="text-muted-foreground text-sm" role="status">
          {notice}
        </p>
      ) : null}
      <Shelf
        apps={apps.filter((app) => app.joined)}
        empty="You have not joined an app yet. Pick one under More apps."
        id="your-apps"
        title="Your apps"
      />
      <Shelf
        apps={apps.filter((app) => !app.joined)}
        empty="There are no more apps to join just now."
        id="more-apps"
        title="More apps"
      />
    </AccountPage>
  );
}
