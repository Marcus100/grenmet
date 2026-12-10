import { textLinkClass } from "@/components/form-styles";
import { PRIVACY_URL, TERMS_URL } from "@/lib/terms";

interface AgreementLineProps {
  /** The exact label of the button right below this line. */
  readonly buttonLabel: string;
}

const linkClass = `${textLinkClass} min-h-0 text-foreground underline`;

/**
 * "By selecting <button>, you agree to the Terms and acknowledge the Privacy
 * Notice." The agreement is the button itself, so this line sits directly above it,
 * at a readable size (#3419). The links are underlined, not only coloured, keep the
 * foreground colour and open in a new tab so the typed email is not lost.
 */
export function AgreementLine({ buttonLabel }: AgreementLineProps) {
  return (
    <p className="text-body-sm text-muted-foreground text-center">
      By selecting {buttonLabel}, you agree to the{" "}
      <a
        className={linkClass}
        href={TERMS_URL}
        rel="noopener noreferrer"
        target="_blank"
      >
        Terms
        <span className="sr-only"> (opens in a new tab)</span>
      </a>{" "}
      and acknowledge the{" "}
      <a
        className={linkClass}
        href={PRIVACY_URL}
        rel="noopener noreferrer"
        target="_blank"
      >
        Privacy Notice
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      .
    </p>
  );
}
