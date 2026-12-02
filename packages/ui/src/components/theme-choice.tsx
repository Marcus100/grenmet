"use client";

import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@barrelsgd/ui/components/ui/dropdown-menu";
import { cn } from "@barrelsgd/ui/lib/utils";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";

export const THEME_OPTIONS = [
  { value: "light", label: "Light", Icon: SunIcon },
  { value: "dark", label: "Dark", Icon: MoonIcon },
  { value: "system", label: "System", Icon: MonitorIcon },
] as const;

/** The stored choice; "system" until the browser has been read. */
function useThemeChoice() {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return { choice: mounted ? (theme ?? "system") : "system", setTheme };
}

/** Light / Dark / System as a segmented control (for a settings page). */
export function ThemeChoice({ className }: { readonly className?: string }) {
  const { choice, setTheme } = useThemeChoice();
  return (
    <fieldset
      className={cn(
        "border-border inline-flex h-11 rounded-full border p-1",
        className
      )}
    >
      <legend className="sr-only">Theme</legend>
      {THEME_OPTIONS.map(({ value, label, Icon }) => (
        <button
          aria-pressed={choice === value}
          className={cn(
            "text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex min-w-20 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-medium focus-visible:ring-2 focus-visible:outline-none",
            choice === value && "bg-primary text-primary-foreground"
          )}
          key={value}
          onClick={() => setTheme(value)}
          type="button"
        >
          <Icon aria-hidden="true" className="size-4" />
          {label}
        </button>
      ))}
    </fieldset>
  );
}

/** Light / Dark / System as radio items, for inside a `DropdownMenuContent`. */
export function ThemeMenuItems() {
  const { choice, setTheme } = useThemeChoice();
  return (
    <DropdownMenuRadioGroup onValueChange={setTheme} value={choice}>
      {THEME_OPTIONS.map(({ value, label, Icon }) => (
        <DropdownMenuRadioItem key={value} value={value}>
          <Icon aria-hidden="true" />
          {label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}
