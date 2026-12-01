import { Button } from "@barrelsgd/ui/components/ui/button";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSafeLocalReturnTo, readQueryParam } from "@/lib/auth-redirect";

export const metadata: Metadata = {
  title: "Redirecting To Sign In",
  description: "Signing in with your Barrels account.",
};

export const dynamic = "force-dynamic";

interface SignInPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * Single sign-on (ADR-0017): /auth/start hands off to auth.barrels.gd. A failed
 * hand-off lands back here with `sign_in=expired`; redirecting again would
 * loop, so say what happened and let the person retry.
 */
export default async function SignIn({ searchParams }: SignInPageProps) {
  const params = await searchParams;
  const returnTo = getSafeLocalReturnTo(readQueryParam(params.returnTo)) ?? "/";
  if (readQueryParam(params.sign_in) !== "expired") {
    redirect(`/auth/start?${new URLSearchParams({ returnTo })}`);
  }
  // Retry goes back through /signin without the expired flag, keeping returnTo.
  const retry = `/signin?${new URLSearchParams({ returnTo })}`;

  return (
    <main
      className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 p-6"
      id="main-content"
    >
      <h1 className="text-foreground text-2xl font-semibold">
        Sign-in did not finish
      </h1>
      <p className="text-muted-foreground" role="alert">
        The sign-in link expired or was refused. Try again, or contact the
        Grenada Meteorological Service if it keeps happening.
      </p>
      <div>
        <Button asChild variant="outline">
          <a href={retry}>Try again</a>
        </Button>
      </div>
    </main>
  );
}
