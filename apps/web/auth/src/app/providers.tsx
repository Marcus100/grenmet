"use client";

import { ConsentPrompt } from "@barrelsgd/ui/components/consent-prompt";
import { PostHogProvider } from "@barrelsgd/ui/components/posthog-provider";
import { ThemeProvider } from "@barrelsgd/ui/components/theme-provider";
import { Toaster } from "@barrelsgd/ui/components/ui/sonner";

export function Providers({
  apiHost,
  apiKey,
  children,
  nonce,
}: {
  apiHost: string;
  apiKey: string;
  children: React.ReactNode;
  /** This request's CSP nonce, for the theme script (#2348). */
  nonce?: string;
}) {
  return (
    <PostHogProvider apiHost={apiHost} apiKey={apiKey}>
      {/* Class-based to match the design system's `dark` variant. */}
      <ThemeProvider nonce={nonce}>
        {children}
        <Toaster position="bottom-right" />
        {/* Legal pages live on the Barrels site, not on this app. */}
        <ConsentPrompt privacyHref="https://barrels.gd/privacy" />
      </ThemeProvider>
    </PostHogProvider>
  );
}
