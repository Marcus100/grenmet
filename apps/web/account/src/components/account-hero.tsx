import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@barrelsgd/ui/components/ui/avatar";
import { Camera } from "@barrelsgd/ui/lib/icons";
import type { Route } from "next";
import Link from "next/link";
import { PROFILE_PHOTO_HREF } from "@/lib/account-sections";
import { initialsFor } from "@/lib/initials";

interface AccountHeroProps {
  readonly email: string;
  readonly name: string | null;
  readonly photoSrc: string | null;
}

/**
 * Who is signed in. On a phone it is a profile card (avatar, name, email); from
 * `lg` it is the centred profile at the top of the page. The avatar's size is
 * reserved in both, so a photo that loads late shifts nothing. The badge goes
 * to the photo editor on the "Personal info" page.
 */
export function AccountHero({ email, name, photoSrc }: AccountHeroProps) {
  return (
    <div className="border-border bg-card flex items-center gap-4 rounded-3xl border p-4 lg:flex-col lg:border-0 lg:bg-transparent lg:px-0 lg:text-center">
      <div className="relative shrink-0">
        <Avatar className="size-16 lg:size-28">
          <AvatarImage alt="" src={photoSrc ?? undefined} />
          <AvatarFallback className="bg-primary text-primary-foreground text-xl font-semibold lg:text-3xl">
            {initialsFor(name, email)}
          </AvatarFallback>
        </Avatar>
        <Link
          aria-label="Edit photo"
          className="bg-card text-foreground border-border focus-visible:ring-ring absolute -right-1 -bottom-1 inline-flex size-8 items-center justify-center rounded-full border shadow-sm before:absolute before:-inset-2 before:content-[''] focus-visible:ring-2 focus-visible:outline-none"
          href={PROFILE_PHOTO_HREF as Route}
        >
          <Camera aria-hidden="true" className="size-4" />
        </Link>
      </div>
      <div className="min-w-0 flex-1 lg:flex-none">
        <h1 className="truncate text-xl font-semibold tracking-tight lg:text-3xl">
          {name ?? email}
        </h1>
        <p className="text-muted-foreground truncate text-sm lg:text-base">
          {email}
        </p>
      </div>
    </div>
  );
}
