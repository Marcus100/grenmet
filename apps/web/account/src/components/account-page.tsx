import { cn } from "@barrelsgd/ui/lib/utils";
import Link from "next/link";
import type { ReactNode } from "react";
import { AccountShell } from "@/components/account-shell";
import type { AccountSection } from "@/lib/account-sections";
import { getSession } from "@/lib/session";

export type SecuritySection = "security" | "password" | "sessions";

const SECURITY_LINKS = [
  { href: "/security", label: "Security", section: "security" },
  { href: "/security/password", label: "Password", section: "password" },
  { href: "/security/sessions", label: "Sessions", section: "sessions" },
] as const;

const SUB_NAV_LINK =
  "inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline";

/** Secondary links between the security pages; the current one is `aria-current`. */
export function SecurityNav({ current }: { current: SecuritySection }) {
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
  /** The signed-in person, when the page already has the session. */
  readonly identity?: { readonly email: string; readonly name: string | null };
  /** Set on the security pages to show the secondary security links. */
  readonly securitySection?: SecuritySection;
  readonly title: string;
}

/**
 * The frame of every inner account page: the shell (left navigation, header
 * menus) and the page title. "Sign out of this app" (ADR-0017) is in the
 * avatar menu.
 */
export async function AccountPage({
  children,
  current,
  description,
  identity,
  securitySection,
  title,
}: AccountPageProps) {
  const who = identity ?? (await getSession());
  return (
    <AccountShell
      current={current}
      email={who?.email ?? ""}
      name={who?.name ?? null}
    >
      <main
        className="mx-auto flex w-full max-w-3xl flex-col gap-8 py-4"
        id="main-content"
      >
        <header className="min-w-0 space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {description ? (
            <p className="text-muted-foreground">{description}</p>
          ) : null}
        </header>
        {securitySection ? <SecurityNav current={securitySection} /> : null}
        {children}
      </main>
    </AccountShell>
  );
}
