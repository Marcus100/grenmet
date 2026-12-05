import { buttonVariants } from "@barrelsgd/ui/components/ui/button";
import { cn } from "@barrelsgd/ui/lib/utils";
import type { Metadata } from "next";
import { AuthHeading, AuthShell } from "@/components/auth-shell";
import {
  type GoogleSignInFailure,
  parseGoogleFailure,
} from "@/lib/google-failure";

export const metadata: Metadata = {
  title: "Google sign-in — Barrels account",
};

interface PageProps {
  searchParams: Promise<{ reason?: string | string[] }>;
}

type ButtonVariant = NonNullable<
  Parameters<typeof buttonVariants>[0]
>["variant"];

interface Action {
  readonly href: string;
  readonly label: string;
  readonly variant: ButtonVariant;
}

const CREATE: Action = {
  href: "/",
  label: "Create an account with email",
  variant: "default",
};
const SIGN_IN: Action = {
  // The email-first screen signs in a passwordless person too; the password form is not the default.
  href: "/",
  label: "Sign in with email",
  variant: "outline",
};
const GOOGLE: Action = {
  href: "/google/start",
  label: "Try Google again",
  variant: "outline",
};

const COPY: Record<GoogleSignInFailure, { title: string; body: string }> = {
  "no-account": {
    title: "No active Barrels account matches that Google email",
    body: "A new Google email creates an account on the spot, so this one is switched off or cannot be used. Sign in with your email if you already have an account, or create one with your email.",
  },
  failed: {
    title: "Google sign-in did not complete",
    body: "Nothing was changed on your account. Try Google again, or use your email instead.",
  },
};

/** The next step comes first: create for a new email, try Google again otherwise. */
const ACTIONS: Record<GoogleSignInFailure, readonly Action[]> = {
  "no-account": [{ ...CREATE, variant: "default" }, SIGN_IN, GOOGLE],
  failed: [
    { ...GOOGLE, variant: "default" },
    SIGN_IN,
    { ...CREATE, variant: "outline" },
  ],
};

/**
 * Shown after the Google callback refuses or fails. The only input is the fixed
 * `reason` value; nothing from Google or the API is echoed back.
 */
export default async function GoogleSignInFailedPage({
  searchParams,
}: PageProps) {
  const params = await searchParams;
  // A repeated `reason` is not one of ours: the generic page.
  const reason = parseGoogleFailure(
    typeof params.reason === "string" ? params.reason : null
  );
  const copy = COPY[reason];

  return (
    <AuthShell>
      <AuthHeading title={copy.title}>{copy.body}</AuthHeading>
      <div className="flex flex-col gap-3">
        {ACTIONS[reason].map((action) => (
          <a
            className={cn(
              buttonVariants({ variant: action.variant }),
              "h-11 w-full"
            )}
            href={action.href}
            key={action.label}
          >
            {action.label}
          </a>
        ))}
      </div>
    </AuthShell>
  );
}
