"use client";

import { ThemeMenuItems } from "@barrelsgd/ui/components/theme-choice";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@barrelsgd/ui/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@barrelsgd/ui/components/ui/dropdown-menu";
import { LogOut } from "@barrelsgd/ui/lib/icons";
import { initialsFor } from "@/components/profile-photo/profile-photo-panel";

interface AvatarMenuProps {
  readonly email: string;
  readonly name: string | null;
  /** Same-origin photo URL, or null for the initials. */
  readonly photoSrc: string | null;
}

/**
 * The header avatar. It opens the person's name and email, the theme choice
 * (Light, Dark, System) and sign-out of this app.
 */
export function AvatarMenu({ email, name, photoSrc }: AvatarMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Your account menu"
        className="focus-visible:ring-ring inline-flex size-11 shrink-0 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
        render={<button type="button" />}
      >
        <Avatar className="size-9">
          <AvatarImage alt="" src={photoSrc ?? undefined} />
          <AvatarFallback className="bg-primary text-primary-foreground text-sm font-semibold">
            {initialsFor(name, email)}
          </AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-64 max-w-[calc(100vw-2rem)]"
        sideOffset={8}
      >
        <div className="flex min-w-0 flex-col gap-0.5 px-2 py-1.5">
          {name ? (
            <p className="truncate text-sm font-semibold">{name}</p>
          ) : null}
          <p className="text-muted-foreground truncate text-xs">{email}</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Theme</DropdownMenuLabel>
          <ThemeMenuItems />
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <form action="/auth/logout" method="post">
          <DropdownMenuItem
            nativeButton
            onClick={(event) =>
              event.currentTarget.closest("form")?.requestSubmit()
            }
            render={<button type="button" />}
          >
            <LogOut aria-hidden="true" />
            Sign out of this app
          </DropdownMenuItem>
        </form>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
