import { ThemeChoice } from "@barrelsgd/ui/components/theme-choice";
import type { Metadata } from "next";
import { AccountPage } from "@/components/account-page";

export const metadata: Metadata = { title: "Appearance" };

/**
 * The theme choice (#2476). It is a preference, so it sits beside
 * "Notification preferences" in the home cards and in search, not on the home
 * page. The choice is kept in this browser (`ThemeProvider` in `layout.tsx`),
 * so the page reads nothing from the API; the avatar menu offers the same choice.
 */
export default function AppearancePage() {
  return (
    <AccountPage
      current="home"
      description="Light, dark, or follow this device. The choice is kept in this browser."
      title="Appearance"
    >
      <ThemeChoice className="self-start" />
    </AccountPage>
  );
}
