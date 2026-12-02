import { Button } from "@barrelsgd/ui/components/ui/button";
import { cn } from "@barrelsgd/ui/lib/utils";
import Link from "next/link";
import type { ReactNode } from "react";
import { AccountLauncher } from "@/components/account-launcher";
import { AccountNav, type AccountSection } from "@/components/account-nav";

export type SecuritySection = "security" | "password" | "sessions";

const SECURITY_LINKS = [
  { href: "/security", label: "Security", section: "security" },
  { href: "/security/password", label: "Password", section: "password" },
  { href: "/security/sessions", label: "Sessions", section: "sessions" },
] as const;

const SUB_NAV_LINK =
  "inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline";

/** Secondary links between the security pages; the current one is `aria-current`. */
function SecurityNav({ current }: { current: SecuritySection }) {
  return (
    <nav
      aria-label="Security sections"
      className="flex flex-wrap gap-x-4 text-sm"
    >
      {SECURITY_LINKS.map((link) => (
        <Link
          aria-current={link.section === current ? "page" : undefined}
          className={cn(SUB_NAV_LINK, link.section === current && "underline")}
          href={link.href}
          key={link.href}
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}

interface AccountPageProps {
  readonly children: ReactNode;
  readonly current: AccountSection;
  readonly description?: string;
  /** Set on the security pages to show the secondary security links. */
  readonly securitySection?: SecuritySection;
  readonly title: string;
}

/**
 * The frame of every signed-in account page: section links, the "Barrels
 * account" label, the page title, and "Sign out of this app" (ADR-0017).
 */
export function AccountPage({
  children,
  current,
  description,
  securitySection,
  title,
}: AccountPageProps) {
  return (
    <main
      className="mx-auto flex w-full max-w-3xl flex-col gap-8 p-6"
      id="main-content"
    >
      <AccountNav current={current} />
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <p className="text-muted-foreground text-sm font-medium">
            Barrels account
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {description ? (
            <p className="text-muted-foreground">{description}</p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <AccountLauncher />
          <form action="/auth/logout" method="post">
            <Button type="submit" variant="outline">
              Sign out of this app
            </Button>
          </form>
        </div>
      </header>
      {securitySection ? <SecurityNav current={securitySection} /> : null}
      {children}
    </main>
  );
}
