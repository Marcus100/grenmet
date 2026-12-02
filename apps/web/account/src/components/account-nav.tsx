import { cn } from "@barrelsgd/ui/lib/utils";
import Link from "next/link";

/** The account's top-level sections, in nav order. */
export const ACCOUNT_SECTIONS = [
  { href: "/", label: "Profile", section: "profile" },
  { href: "/bookings", label: "My bookings", section: "bookings" },
  { href: "/security", label: "Security", section: "security" },
  { href: "/apps", label: "Apps", section: "apps" },
  { href: "/access", label: "Access", section: "access" },
  { href: "/organisations", label: "Organisations", section: "organisations" },
  { href: "/rewards", label: "Rewards", section: "rewards" },
  { href: "/tickets", label: "Tickets", section: "tickets" },
] as const;

export type AccountSection = (typeof ACCOUNT_SECTIONS)[number]["section"];

interface AccountNavProps {
  current: AccountSection;
}

const NAV_LINK =
  "inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline";

/**
 * The account's sections. The current one is marked with `aria-current`. Each
 * link is at least 44 px tall: a 20 px text link is hard to hit on a phone.
 */
export function AccountNav({ current }: AccountNavProps) {
  return (
    <nav aria-label="Account" className="flex flex-wrap gap-x-4 text-sm">
      {ACCOUNT_SECTIONS.map((link) => (
        <Link
          aria-current={link.section === current ? "page" : undefined}
          className={cn(NAV_LINK, link.section === current && "underline")}
          href={link.href}
          key={link.href}
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
