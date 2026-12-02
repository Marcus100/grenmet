import { cn } from "@barrelsgd/ui/lib/utils";
import Link from "next/link";
import { type AccountPagePath, accountPageHref } from "@/lib/account-links";

/**
 * The account tab bar. Profile, Password, Security, Sessions, Apps, Tickets,
 * Rewards and Access moved to the account app (ADR-0057), so those tabs link
 * there. Organisations is still served here.
 */
export const ACCOUNT_TABS = [
  { account: "/", label: "Profile" },
  { account: "/security/password", label: "Password" },
  { account: "/security", label: "Security" },
  { account: "/security/sessions", label: "Sessions" },
  { account: "/apps", label: "Apps" },
  { href: "/organisations", label: "Organisations" },
  { account: "/tickets", label: "Tickets" },
  { account: "/rewards", label: "Rewards" },
  { account: "/access", label: "Access" },
] as const satisfies ReadonlyArray<
  | { readonly href: string; readonly label: string }
  | { readonly account: AccountPagePath; readonly label: string }
>;

type LocalTab = Extract<(typeof ACCOUNT_TABS)[number], { href: string }>;

export type AccountTab = LocalTab["href"];

export function AccountTabs({ current }: { current: AccountTab }) {
  return (
    <nav
      aria-label="Account"
      className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0"
    >
      <div className="border-border flex min-w-max gap-6 border-b">
        {ACCOUNT_TABS.map((tab) => {
          const isLocal = "href" in tab;
          const isCurrent = isLocal && tab.href === current;
          const className = cn(
            "-mb-px border-b-2 pb-3 text-sm font-medium transition",
            isCurrent
              ? "text-foreground border-primary"
              : "text-muted-foreground hover:text-foreground border-transparent"
          );
          // The account app is another host, so its tabs are plain links.
          return isLocal ? (
            <Link
              aria-current={isCurrent ? "page" : undefined}
              className={className}
              href={tab.href}
              key={tab.label}
            >
              {tab.label}
            </Link>
          ) : (
            <a
              className={className}
              href={accountPageHref(tab.account)}
              key={tab.label}
            >
              {tab.label}
            </a>
          );
        })}
      </div>
    </nav>
  );
}
