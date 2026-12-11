import type { Route } from "next";
import Link from "next/link";
import { AgreementLine } from "@/components/agreement-line";
import { secondaryButtonClass, textLinkClass } from "@/components/form-styles";
import { signInPath } from "@/lib/sign-in-links";

/** The button is the agreement (#3419); the line above it links the Terms and Privacy Notice. */
const GOOGLE_AGREE_LABEL = "Agree and continue with Google";

/**
 * "Agree and continue with Google". A plain link: /google/start redirects to Google, so a
 * client-side navigation would fetch a cross-origin redirect (it fails
 * connect-src and CORS rejects it). A full page load goes straight to Google.
 */
export function GoogleSignInLink({ returnTo }: { returnTo: string | null }) {
  return (
    <div className="space-y-3">
      <AgreementLine buttonLabel={GOOGLE_AGREE_LABEL} />
      <a
        className={secondaryButtonClass}
        href={signInPath("/google/start", { returnTo })}
      >
        {GOOGLE_AGREE_LABEL}
      </a>
    </div>
  );
}

/**
 * The other ways in, kept behind one small disclosure so the first screen asks
 * a single question (the email). A native <details>: it opens without script.
 */
export function MoreWaysToSignIn({ passwordHref }: { passwordHref: Route }) {
  return (
    <details className="text-body-sm text-center">
      <summary className="text-muted-foreground hover:text-foreground inline-flex min-h-11 cursor-pointer items-center underline-offset-4 hover:underline">
        More ways to sign in
      </summary>
      <p className="mt-1">
        <Link
          className={`${textLinkClass} inline-flex min-h-11 items-center`}
          href={passwordHref}
        >
          Sign in with a password
        </Link>
      </p>
    </details>
  );
}
