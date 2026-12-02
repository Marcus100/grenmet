import type { IconTileTone } from "@barrelsgd/ui/components/ui/icon-tile";
import {
  Bell,
  Building2,
  CalendarCheck,
  Home,
  KeyRound,
  LayoutGrid,
  Lock,
  type LucideIcon,
  MonitorSmartphone,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Ticket,
  Trash2,
  UserRound,
  UsersRound,
} from "@barrelsgd/ui/lib/icons";

/** The account's top-level sections, in navigation order. */
export const ACCOUNT_SECTIONS = [
  { href: "/", icon: Home, label: "Home", section: "profile", tone: "primary" },
  {
    href: "/security",
    icon: ShieldCheck,
    label: "Security",
    section: "security",
    tone: "success",
  },
  {
    href: "/apps",
    icon: LayoutGrid,
    label: "Apps",
    section: "apps",
    tone: "info",
  },
  {
    href: "/access",
    icon: KeyRound,
    label: "Access",
    section: "access",
    tone: "warning",
  },
  {
    href: "/organisations",
    icon: Building2,
    label: "Organisations",
    section: "organisations",
    tone: "primary",
  },
  {
    href: "/bookings",
    icon: CalendarCheck,
    label: "My bookings",
    section: "bookings",
    tone: "info",
  },
  {
    href: "/tickets",
    icon: Ticket,
    label: "Tickets",
    section: "tickets",
    tone: "danger",
  },
  {
    href: "/rewards",
    icon: Sparkles,
    label: "Rewards",
    section: "rewards",
    tone: "warning",
  },
] as const satisfies readonly {
  href: string;
  icon: LucideIcon;
  label: string;
  section: string;
  tone: IconTileTone;
}[];

export type AccountSection = (typeof ACCOUNT_SECTIONS)[number]["section"];

/** Where the footer links go. The pages live on the Barrels company site. */
export const FOOTER_LINKS = [
  { href: "https://barrels.gd/privacy", label: "Privacy" },
  { href: "https://barrels.gd/terms", label: "Terms" },
  { href: "mailto:support@barrels.gd", label: "Help" },
] as const;

export const PRIVACY_NOTE =
  "Only you can see this page. Barrels keeps your details to run your account, and you decide what is shared.";

/** One row of a phone card group. A row without `href` is "Coming soon". */
export interface AccountRow {
  readonly href?: string;
  readonly icon: LucideIcon;
  readonly summary: string;
  readonly title: string;
  readonly tone: IconTileTone;
}

export interface AccountGroup {
  readonly label: string;
  readonly rows: readonly AccountRow[];
}

/** What a few rows say when the security read worked. */
export interface SecuritySummary {
  readonly passwordChangedAt: string | null;
  readonly totpEnabled: boolean;
}

/** Date for the password row: "1 November 2026". */
function longDate(value: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(new Date(value));
}

export function accountGroups(
  security: SecuritySummary | null
): readonly AccountGroup[] {
  let twoStep = "Add a second step when you sign in";
  let password = "Choose a new password";
  if (security) {
    twoStep = security.totpEnabled ? "On" : "Off. Turn it on for safety";
    if (security.passwordChangedAt) {
      password = `Last changed ${longDate(security.passwordChangedAt)}`;
    }
  }
  return [
    {
      label: "Personal info",
      rows: [
        {
          href: "/#profile-photo",
          icon: UserRound,
          summary: "Your name, phone number and photo",
          title: "Personal info",
          tone: "primary",
        },
      ],
    },
    {
      label: "Security & sign-in",
      rows: [
        {
          href: "/security",
          icon: Smartphone,
          summary: twoStep,
          title: "Two-step sign-in",
          tone: "success",
        },
        {
          href: "/security",
          icon: KeyRound,
          summary: "Codes for when you lose your device",
          title: "Recovery codes",
          tone: "success",
        },
        {
          href: "/security/sessions",
          icon: MonitorSmartphone,
          summary: "Devices signed in to your account",
          title: "Sessions",
          tone: "info",
        },
        {
          href: "/security/password",
          icon: Lock,
          summary: password,
          title: "Password",
          tone: "warning",
        },
        {
          href: "/apps",
          icon: LayoutGrid,
          summary: "Barrels apps you have joined",
          title: "Connected apps",
          tone: "info",
        },
      ],
    },
    {
      label: "Bookings & tickets",
      rows: [
        {
          href: "/bookings",
          icon: CalendarCheck,
          summary: "Appointments you have made",
          title: "Bookings",
          tone: "info",
        },
        {
          href: "/tickets",
          icon: Ticket,
          summary: "Tickets for events",
          title: "Tickets",
          tone: "danger",
        },
        {
          href: "/rewards",
          icon: Sparkles,
          summary: "Stamps, streaks and achievements",
          title: "Rewards",
          tone: "warning",
        },
      ],
    },
    {
      label: "Organisations & roles",
      rows: [
        {
          href: "/organisations",
          icon: Building2,
          summary: "Businesses you belong to",
          title: "Organisations",
          tone: "primary",
        },
        {
          href: "/access",
          icon: UsersRound,
          summary: "The roles and permissions you hold",
          title: "My roles",
          tone: "neutral",
        },
      ],
    },
    {
      label: "Data & privacy",
      rows: [
        {
          href: "/notifications",
          icon: Bell,
          summary: "Choose which emails and alerts you get",
          title: "Notification preferences",
          tone: "info",
        },
      ],
    },
  ];
}

/** "Delete my account" sits in a card of its own, apart from everyday rows. */
export const DELETE_ACCOUNT_ROW: AccountRow = {
  href: "/delete-account",
  icon: Trash2,
  summary: "Close your account and remove your data",
  title: "Delete my account",
  tone: "danger",
};

/** The static index the home search filters, client-side. */
export interface SearchEntry {
  readonly href: string;
  readonly keywords: string;
  readonly title: string;
}

export const SEARCH_INDEX: readonly SearchEntry[] = [
  {
    href: "/",
    keywords: "profile name phone photo picture avatar details username",
    title: "Personal info",
  },
  {
    href: "/profile/name",
    keywords: "first last name change",
    title: "Change your name",
  },
  {
    href: "/profile/phone",
    keywords: "phone number mobile contact",
    title: "Change your phone number",
  },
  {
    href: "/#profile-photo",
    keywords: "profile photo picture avatar upload",
    title: "Profile photo",
  },
  {
    href: "/security",
    keywords: "two-step 2fa authenticator mfa verification sign-in",
    title: "Two-step sign-in",
  },
  {
    href: "/security",
    keywords: "recovery backup codes lost device",
    title: "Recovery codes",
  },
  {
    href: "/security",
    keywords: "email address change confirm",
    title: "Email address",
  },
  {
    href: "/security/password",
    keywords: "password change security",
    title: "Password",
  },
  {
    href: "/security/sessions",
    keywords: "sessions devices signed in sign out everywhere",
    title: "Sessions",
  },
  {
    href: "/apps",
    keywords: "apps connected join leave",
    title: "Connected apps",
  },
  {
    href: "/access",
    keywords: "roles permissions access",
    title: "My roles and access",
  },
  {
    href: "/organisations",
    keywords: "organisations businesses teams invitation",
    title: "Organisations",
  },
  {
    href: "/bookings",
    keywords: "bookings appointments upcoming past cancelled",
    title: "My bookings",
  },
  { href: "/tickets", keywords: "tickets events", title: "Tickets" },
  {
    href: "/rewards",
    keywords: "rewards stamps streak passport achievements check-in",
    title: "Rewards",
  },
  {
    href: "/notifications",
    keywords: "notifications preferences emails alerts bell mute",
    title: "Notification preferences",
  },
  {
    href: "/delete-account",
    keywords: "delete close remove account erase data privacy",
    title: "Delete my account",
  },
  {
    href: "/#appearance",
    keywords: "theme dark light mode appearance",
    title: "Theme: light, dark or system",
  },
];
