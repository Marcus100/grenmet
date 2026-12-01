// An organiser's public links as addresses. The API stores them normalised
// (https website, E.164 phone, WhatsApp digits, handles without "@"), so this
// only builds addresses from those forms and drops anything that does not fit:
// a stored value can never become a link with another scheme or host.

import type { OrganiserLinks } from "@/domain/types";

export type OrganiserLinkKind =
  | "website"
  | "email"
  | "phone"
  | "whatsapp"
  | "instagram"
  | "facebook"
  | "tiktok";

export interface OrganiserLink {
  /** Opens another site: shown in a new tab. */
  readonly external: boolean;
  readonly href: string;
  readonly kind: OrganiserLinkKind;
  /** The accessible name, e.g. "Instagram @crew.gd". */
  readonly label: string;
}

/** The order the links appear in: the organiser's own site, then direct contact, then socials. */
export const LINK_ORDER: readonly OrganiserLinkKind[] = [
  "website",
  "email",
  "phone",
  "whatsapp",
  "instagram",
  "facebook",
  "tiktok",
];

const E164 = /^\+[1-9]\d{6,14}$/u;
const DIGITS = /^[1-9]\d{6,14}$/u;
const INSTAGRAM = /^[A-Za-z0-9._]{1,30}$/u;
const FACEBOOK = /^[A-Za-z0-9.]{5,50}$/u;
const FACEBOOK_ID = /^\d{5,20}$/u;
const TIKTOK = /^[A-Za-z0-9._]{2,24}$/u;
const EMAIL = /^[^\s@]+@[^\s@]+$/u;
const LEADING_WWW = /^www\./u;

/** The site's address when it is a plain https URL with a host, else null. */
export function safeWebsite(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname !== "" &&
      url.username === "" &&
      url.password === ""
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** The host shown for a website link, without "www.". */
function siteName(href: string): string {
  return new URL(href).hostname.replace(LEADING_WWW, "");
}

function mailto(value: string): string {
  // Encoded so a "?" or "%" cannot add headers (cc, body); "@" stays readable.
  const at = value.lastIndexOf("@");
  return `mailto:${encodeURIComponent(value.slice(0, at))}@${encodeURIComponent(value.slice(at + 1))}`;
}

function build(kind: OrganiserLinkKind, value: string): OrganiserLink | null {
  switch (kind) {
    case "website": {
      const href = safeWebsite(value);
      return href
        ? { kind, href, label: `Website ${siteName(href)}`, external: true }
        : null;
    }
    case "email":
      return EMAIL.test(value)
        ? {
            kind,
            href: mailto(value),
            label: `Email ${value}`,
            external: false,
          }
        : null;
    case "phone":
      return E164.test(value)
        ? {
            kind,
            href: `tel:${value}`,
            label: `Call ${value}`,
            external: false,
          }
        : null;
    case "whatsapp":
      return DIGITS.test(value)
        ? {
            kind,
            href: `https://wa.me/${value}`,
            label: "WhatsApp",
            external: true,
          }
        : null;
    case "instagram":
      return INSTAGRAM.test(value)
        ? {
            kind,
            href: `https://www.instagram.com/${value}`,
            label: `Instagram @${value}`,
            external: true,
          }
        : null;
    case "facebook":
      if (FACEBOOK_ID.test(value)) {
        return {
          kind,
          href: `https://www.facebook.com/profile.php?id=${value}`,
          label: "Facebook",
          external: true,
        };
      }
      return FACEBOOK.test(value)
        ? {
            kind,
            href: `https://www.facebook.com/${value}`,
            label: `Facebook ${value}`,
            external: true,
          }
        : null;
    case "tiktok":
      return TIKTOK.test(value)
        ? {
            kind,
            href: `https://www.tiktok.com/@${value}`,
            label: `TikTok @${value}`,
            external: true,
          }
        : null;
    default:
      return null;
  }
}

/** The links the organiser filled in, in `LINK_ORDER`; empty when none are set. */
export function organiserLinks(
  links: OrganiserLinks | null | undefined
): OrganiserLink[] {
  if (!links) {
    return [];
  }
  const built: OrganiserLink[] = [];
  for (const kind of LINK_ORDER) {
    const value = links[kind]?.trim();
    const link = value ? build(kind, value) : null;
    if (link) {
      built.push(link);
    }
  }
  return built;
}
