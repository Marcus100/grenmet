import { Button } from "@barrelsgd/ui/components/ui/button";
import { Input } from "@barrelsgd/ui/components/ui/input";
import { Label } from "@barrelsgd/ui/components/ui/label";
import { CARD, FOCUS } from "@/components/studio/studio-ui";

/**
 * A plain GET form that finds one booking by its short reference (such as
 * SAL-1001). The page does the lookup and jumps to the booking; it works without
 * JavaScript. `missing` is the reference typed when nothing matched.
 */
export function ReferenceSearch({
  action,
  missing,
}: {
  action: string;
  missing: string | null;
}) {
  return (
    <section aria-label="Booking reference search" className={CARD}>
      <form
        action={action}
        className="flex flex-wrap items-end gap-3"
        method="get"
      >
        <div className="min-w-0 flex-1 space-y-1">
          <Label className="font-medium" htmlFor="booking-reference">
            Find a booking by reference
          </Label>
          <Input
            autoComplete="off"
            className="h-11"
            id="booking-reference"
            maxLength={20}
            name="reference"
            placeholder="SAL-1001"
            required
          />
        </div>
        <Button className={`h-11 ${FOCUS}`} type="submit" variant="outline">
          Find
        </Button>
      </form>
      {missing ? (
        <p aria-live="polite" className="text-muted-foreground mt-3 text-sm">
          No booking has the reference {missing}. Check it and try again.
        </p>
      ) : null}
    </section>
  );
}
