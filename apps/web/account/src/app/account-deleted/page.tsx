import type { Metadata } from "next";

export const metadata: Metadata = { title: "Account deleted" };

/** The Barrels company site: where the person goes once the account is gone. */
const BARRELS_HOME = "https://barrels.gd";

/**
 * Where "Delete my account" lands (#2272). Public (`proxy.ts`): the account and
 * every session are gone by now, so this page reads nothing and needs no
 * session.
 */
export default function AccountDeletedPage() {
  return (
    <main
      className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-4 px-4 py-12"
      id="main-content"
    >
      <h1 className="text-2xl font-semibold tracking-tight">
        Your account is deleted
      </h1>
      <p className="text-muted-foreground">
        You have been signed out on every device. A last email to your old
        address confirms it.
      </p>
      <a
        className="text-foreground inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline"
        href={BARRELS_HOME}
      >
        Go to Barrels
      </a>
    </main>
  );
}
