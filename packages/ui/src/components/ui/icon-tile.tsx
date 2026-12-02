import { cn } from "@barrelsgd/ui/lib/utils";
import type { LucideIcon } from "lucide-react";

/**
 * Tones are tints of existing semantic tokens, so each one reads in both the
 * light and the dark theme without a new variable.
 */
const TONES = {
  neutral: "bg-muted text-foreground",
  primary: "bg-primary/10 text-primary",
  info: "bg-info/15 text-info",
  success: "bg-success/15 text-success",
  warning: "bg-warning/25 text-foreground",
  danger: "bg-destructive/10 text-destructive",
} as const;

const SIZES = {
  md: "size-10 [&_svg]:size-5",
  lg: "size-12 [&_svg]:size-6",
} as const;

export type IconTileTone = keyof typeof TONES;

interface IconTileProps extends React.ComponentProps<"span"> {
  readonly icon: LucideIcon;
  /** A circle (default) or a rounded square. */
  readonly shape?: "circle" | "squircle";
  readonly size?: keyof typeof SIZES;
  readonly tone?: IconTileTone;
}

/**
 * A soft-coloured tile that holds one icon: the leading mark of a navigation
 * item or settings row. Decorative (`aria-hidden`); the label beside it names
 * the thing. Its size is fixed, so it never shifts the layout.
 */
export function IconTile({
  className,
  icon: Icon,
  shape = "circle",
  size = "md",
  tone = "neutral",
  ...props
}: IconTileProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        shape === "circle" ? "rounded-full" : "rounded-xl",
        SIZES[size],
        TONES[tone],
        className
      )}
      data-slot="icon-tile"
      {...props}
    >
      <Icon />
    </span>
  );
}
