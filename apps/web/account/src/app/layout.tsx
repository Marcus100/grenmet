import "./globals.css";
import { PublicEnvScript } from "@barrelsgd/ui/components/public-env-script";

import { ThemeProvider } from "@barrelsgd/ui/components/theme-provider";
import { SkipLink } from "@barrelsgd/ui/components/ui/skip-link";
import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { SignInCompletedMarker } from "@/components/sign-in-completed-marker";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Your Barrels account",
    template: "%s | Barrels account",
  },
  description: "Manage your Barrels account, by Barrels Grenada.",
  // A personal page for each signed-in person: never indexed.
  robots: { index: false, follow: false },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    // next-themes sets the theme class before hydration.
    <html className={inter.variable} lang="en" suppressHydrationWarning>
      <body className="bg-background text-foreground min-h-screen font-sans antialiased">
        <PublicEnvScript />
        <SignInCompletedMarker />
        <SkipLink />
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
