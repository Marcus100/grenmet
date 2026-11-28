import {
  BARRELS_SUPPORT_EMAIL,
  BARRELS_SUPPORT_HREF,
} from "@barrelsgd/ui/lib/support";
import { CARD, CARD_LINK } from "@/components/studio/studio-ui";

/**
 * While self sign-up is off, Barrels staff set each business up by hand (#2048).
 * The address is shown as text too: a mailto link may do nothing.
 */
export function BarrelsSetsYouUp() {
  return (
    <section
      aria-labelledby="barrels-sets-you-up"
      className={`${CARD} space-y-3`}
    >
      <h2
        className="text-foreground text-lg font-semibold"
        id="barrels-sets-you-up"
      >
        Want online bookings for your business?
      </h2>
      <p className="text-foreground/80">
        We set new businesses up ourselves for now. Tell us your business name
        and what you offer, and we will build your booking page with you.
      </p>
      <p className="text-foreground/80">
        Email Barrels support at{" "}
        <a className={CARD_LINK} href={BARRELS_SUPPORT_HREF}>
          {BARRELS_SUPPORT_EMAIL}
        </a>
      </p>
    </section>
  );
}
