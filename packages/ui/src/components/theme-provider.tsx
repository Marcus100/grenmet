"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";

/**
 * The shared light / dark / system theme (next-themes). Class-based, to match
 * the design system's `dark` variant; the choice is kept in localStorage and
 * defaults to the device setting. Put it inside `<body>` and add
 * `suppressHydrationWarning` to `<html>`, since the class is set before
 * hydration.
 *
 * next-themes sets that class with an inline script. An app with a nonce
 * Content-Security-Policy (`NONCE_APPS`) must pass this request's nonce
 * (`scriptNonceFromHeaders`), or the script is blocked and the page flashes
 * the wrong theme.
 */
export function ThemeProvider({
  children,
  nonce,
}: {
  children: React.ReactNode;
  nonce?: string;
}) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="system"
      disableTransitionOnChange
      enableSystem
      nonce={nonce}
    >
      {children}
    </NextThemesProvider>
  );
}
