/**
 * "Open Gmail" / "Open Outlook" on the code screen (#3087). Plain web links:
 * a phone hands them to the mail app when it is installed. They carry nothing
 * about the person, only the inbox address of the mail service.
 */
export interface MailLink {
  readonly href: string;
  readonly label: string;
}

const GMAIL: MailLink = {
  href: "https://mail.google.com/mail/u/0/#inbox",
  label: "Open Gmail",
};
const OUTLOOK: MailLink = {
  href: "https://outlook.live.com/mail/0/inbox",
  label: "Open Outlook",
};

const OUTLOOK_DOMAINS = new Set([
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
]);

/** The mail service of the address first, then the other: a work or school
 * address may sit on either, so both are offered. */
export function mailLinksFor(email: string): readonly MailLink[] {
  const domain = email.split("@").pop()?.toLowerCase() ?? "";
  return OUTLOOK_DOMAINS.has(domain) ? [OUTLOOK, GMAIL] : [GMAIL, OUTLOOK];
}
