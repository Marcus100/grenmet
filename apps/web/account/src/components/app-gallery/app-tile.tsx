import type { LauncherAppMeta } from "@barrelsgd/ui/lib/app-launcher";
import { cn } from "@barrelsgd/ui/lib/utils";
import type { ReactNode } from "react";
import { AppSheet } from "@/components/app-gallery/app-sheet";
import {
  primaryButtonClass,
  secondaryButtonClass,
} from "@/components/form-styles";
import { StatusBadge } from "@/components/settings-rows";
import {
  describeAccess,
  type GalleryAccountApp,
  type GalleryState,
  type GalleryTile,
  galleryState,
  joinedLine,
  STATE_WORDS,
} from "@/lib/app-gallery";

/** The Apps page copy, shared with its loading frame so nothing moves. */
export const APPS_DESCRIPTION =
  "Open an app, join a new one, or leave one you no longer need. Each app keeps its own sign-in.";

/** 3 across on a phone, 4 from `sm`, 6 from `md` (the page is `max-w-3xl`). */
export const SHELF_GRID =
  "grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6";

/** Every tile, and its placeholder while loading, is this tall. */
export const TILE_HEIGHT = "h-32";

const TILE = cn(
  TILE_HEIGHT,
  "hover:bg-muted focus-visible:ring-ring flex w-full min-w-0 flex-col items-center gap-2 rounded-xl p-2 focus-visible:ring-2 focus-visible:outline-none"
);

const MORE_BUTTON =
  "absolute top-0 right-0 flex size-11 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

// The short word under a tile whose tap does not lead to a Join button, so the
// state is readable before the sheet opens. The full sentence is in the sheet.
const TILE_CAPTIONS: Readonly<Partial<Record<GalleryState, string>>> = {
  pending: "Waiting",
  "admin-only": "Admin only",
};

const BADGE_TONES = {
  joined: "on",
  pending: "neutral",
  "admin-only": "off",
  "not-joined": "off",
} as const satisfies Record<GalleryState, "on" | "off" | "neutral">;

/**
 * The app's logo: the launcher's colour and icon, the same drawing as the
 * header launcher and the store. An app the launcher has no tile for gets a
 * neutral square with its first letter.
 */
export function AppIcon({
  className,
  meta,
  name,
}: {
  readonly className?: string;
  readonly meta?: LauncherAppMeta;
  readonly name: string;
}) {
  const Icon = meta?.icon;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl text-xl font-semibold",
        meta?.colour ?? "border-border bg-muted text-foreground border",
        className
      )}
    >
      {Icon ? <Icon className="size-7" /> : name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

function TileFace({
  caption,
  spoken,
  tile,
}: {
  readonly caption?: string;
  /** Read after the name by screen readers: the state and what a tap does. */
  readonly spoken: string;
  readonly tile: GalleryTile;
}) {
  return (
    <>
      <AppIcon meta={tile.meta} name={tile.name} />
      <span className="flex w-full flex-col items-center">
        <span className="text-foreground line-clamp-2 h-8 w-full text-center text-xs leading-4 font-medium">
          {tile.name}
          <span className="sr-only">, {spoken}</span>
        </span>
        <span
          aria-hidden="true"
          className="text-muted-foreground h-4 w-full truncate text-center text-xs leading-4"
        >
          {caption}
        </span>
      </span>
    </>
  );
}

function MoreDots() {
  return (
    <svg
      aria-hidden="true"
      className="size-5"
      fill="currentColor"
      viewBox="0 0 20 20"
    >
      <circle cx="4" cy="10" r="1.75" />
      <circle cx="10" cy="10" r="1.75" />
      <circle cx="16" cy="10" r="1.75" />
    </svg>
  );
}

interface AppActions {
  readonly join: (formData: FormData) => Promise<never>;
  readonly leave: (formData: FormData) => Promise<never>;
}

function AppKeyForm({
  action,
  appKey,
  children,
}: {
  readonly action: (formData: FormData) => Promise<never>;
  readonly appKey: string;
  readonly children: ReactNode;
}) {
  return (
    <form action={action}>
      <input name="app" type="hidden" value={appKey} />
      {children}
    </form>
  );
}

/**
 * What a tile's sheet holds: the logo, name and state, the catalogue's line on
 * the app, what joining or leaving means, the joined date, then the actions.
 */
function SheetBody({
  actions,
  app,
  tile,
}: {
  readonly actions: AppActions;
  readonly app: GalleryAccountApp;
  readonly tile: GalleryTile;
}) {
  const state = galleryState(app);
  const joined = joinedLine(app);
  const canLeave = app.joined && app.can_leave;
  const canJoin = !(app.joined || app.pending) && app.can_join;
  return (
    <div className="flex flex-col gap-4 p-5">
      <div className="flex items-center gap-3">
        <AppIcon className="size-12" meta={tile.meta} name={tile.name} />
        <div className="min-w-0 space-y-1">
          <h2 className="text-foreground truncate text-lg font-semibold">
            {tile.name}
          </h2>
          <StatusBadge tone={BADGE_TONES[state]}>
            {STATE_WORDS[state]}
          </StatusBadge>
        </div>
      </div>
      <div className="space-y-2 text-sm">
        {tile.summary ? (
          <p className="text-foreground">{tile.summary}</p>
        ) : null}
        <p className="text-muted-foreground">{describeAccess(app)}</p>
        {joined ? <p className="text-muted-foreground">{joined}</p> : null}
      </div>
      {/* The actions of one app, most used first. "Remove and erase" (#2544)
          takes the last place here, under Leave. */}
      <div className="flex flex-col gap-2">
        {app.joined && tile.href ? (
          <a className={primaryButtonClass} href={tile.href}>
            Open<span className="sr-only"> {tile.name}</span>
          </a>
        ) : null}
        {canJoin ? (
          <AppKeyForm action={actions.join} appKey={app.key}>
            <button className={primaryButtonClass} type="submit">
              Join<span className="sr-only"> {tile.name}</span>
            </button>
          </AppKeyForm>
        ) : null}
        {canLeave ? (
          <AppKeyForm action={actions.leave} appKey={app.key}>
            <button className={secondaryButtonClass} type="submit">
              Leave<span className="sr-only"> {tile.name}</span>
            </button>
          </AppKeyForm>
        ) : null}
      </div>
      <form method="dialog">
        <button
          className="text-foreground hover:bg-muted focus-visible:ring-ring min-h-11 w-full rounded-lg text-sm font-medium focus-visible:ring-2 focus-visible:outline-none"
          type="submit"
        >
          Close
        </button>
      </form>
    </div>
  );
}

/**
 * One app in a shelf. A joined app whose address is known is a link that opens
 * it, with a three-dot button for its sheet; any other tile is one button that
 * opens the sheet. Join, Leave and the wording live in the sheet.
 */
export function AppTile({
  actions,
  app,
  tile,
}: {
  readonly actions: AppActions;
  readonly app: GalleryAccountApp;
  readonly tile: GalleryTile;
}) {
  const state = galleryState(app);
  const words = STATE_WORDS[state].toLowerCase();
  const sheet = <SheetBody actions={actions} app={app} tile={tile} />;
  if (app.joined && tile.href) {
    return (
      <li className="relative">
        <a className={TILE} href={tile.href}>
          <TileFace spoken={`${words}, opens the app`} tile={tile} />
        </a>
        <AppSheet
          label={tile.name}
          trigger={<MoreDots />}
          triggerClassName={MORE_BUTTON}
          triggerLabel={`${tile.name}: details and options`}
        >
          {sheet}
        </AppSheet>
      </li>
    );
  }
  return (
    <li>
      <AppSheet
        label={tile.name}
        trigger={
          <TileFace
            caption={TILE_CAPTIONS[state]}
            spoken={`${words}, shows details`}
            tile={tile}
          />
        }
        triggerClassName={TILE}
      >
        {sheet}
      </AppSheet>
    </li>
  );
}
