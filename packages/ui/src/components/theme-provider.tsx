"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";

/**
 * The shared light / dark / system theme (next-themes). Class-based, to match
 * the design system's `dark` variant; the choice is kept in localStorage and
 * defaults to the device setting. Put it inside `<body>` and add
 * `suppressHydrationWarning` to `<html>`, since the class is set before
 * hydration.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="system"
      disableTransitionOnChange
      enableSystem
    >
      {children}
    </NextThemesProvider>
  );
}
