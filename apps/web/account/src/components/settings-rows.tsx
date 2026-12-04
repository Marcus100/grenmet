import type { ReactNode } from "react";

interface SettingsRowProps {
  readonly action?: ReactNode;
  readonly children?: ReactNode;
  readonly description?: ReactNode;
  readonly title: string;
}

/** One setting: its title and status on the left, its action on the right. */
export function SettingsRow({
  action,
  children,
  description,
  title,
}: SettingsRowProps) {
  return (
    <div className="space-y-3 py-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h3 className="text-foreground text-sm font-medium">{title}</h3>
          {description ? (
            <div className="text-muted-foreground text-sm">{description}</div>
          ) : null}
        </div>
        {action ? <div className="flex shrink-0 gap-2">{action}</div> : null}
      </div>
      {children}
    </div>
  );
}

/** A titled group of settings rows, divided by rules (docs/design/account.md). */
export function SettingsSection({
  children,
  title,
}: {
  readonly children: ReactNode;
  readonly title: string;
}) {
  return (
    <section aria-label={title} className="space-y-1">
      <h2 className="text-foreground text-lg font-semibold">{title}</h2>
      <div className="divide-border border-border divide-y border-b">
        {children}
      </div>
    </section>
  );
}

/** A status word in a pill. Colour never stands alone: the word says the state. */
export function StatusBadge({
  children,
  tone,
}: {
  readonly children: ReactNode;
  readonly tone: "on" | "off" | "neutral";
}) {
  const tones = {
    // Ink text on the green tint: green text on the tint fell below 4.5:1 in
    // light mode (#2633); the border and tint still carry the colour.
    on: "border-success/40 bg-success/10 text-foreground",
    off: "border-border bg-muted text-muted-foreground",
    neutral: "border-border text-muted-foreground",
  } as const;
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-sm font-medium ${tones[tone]}`}
    >
      {children}
    </span>
  );
}
