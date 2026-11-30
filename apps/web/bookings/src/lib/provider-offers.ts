// A provider's own price and length for each service they offer (#2054): the
// form's validation, the rows the People section draws and the state the save
// and clear actions hand back. Limits mirror the API's BookingProviderOfferUpdate
// (price 0 to 100,000,000 minor units, length 5 to 720 minutes). No I/O, so
// client components and tests can use it alone.

import type {
  BookingProviderOffer,
  BookingServicePublic,
} from "@barrelsgd/api-client";
import type { FormState } from "@barrelsgd/ui/lib/form-state";
import { moneyInput, parseMoney } from "@/lib/settings-view";
import type { StudioFailure } from "@/lib/studio-errors";

/** The API's price ceiling, in minor units (1,000,000.00 in a two-decimal currency). */
export const OFFER_PRICE_MAX_MINOR = 100_000_000;
export const OFFER_LENGTH_MIN = 5;
export const OFFER_LENGTH_MAX = 720;

const WHOLE = /^\d+$/u;

/** The two fields of an offer row that the API or the rules can refuse. */
export interface OfferFieldErrors {
  length?: string;
  price?: string;
}

/** What the save and clear actions hand back to a row. */
export type OfferState = FormState<
  { message: string },
  StudioFailure & { fields?: OfferFieldErrors }
>;

export type OfferInput =
  | { ok: true; durationMin: number | null; priceMinor: number | null }
  | { fields: OfferFieldErrors; message: string; ok: false };

/**
 * The typed price (in the business currency, such as "25.50") and length
 * (whole minutes) as the API takes them. Blank means null, which is the
 * service's own value. Nothing typed at all is a clear.
 */
export function offerInput(priceText: string, lengthText: string): OfferInput {
  const fields: OfferFieldErrors = {};
  let priceMinor: number | null = null;
  const price = priceText.trim();
  if (price !== "") {
    const parsed = parseMoney(price);
    if (parsed === null) {
      fields.price = "Enter the price as an amount like 25 or 25.50.";
    } else if (parsed > OFFER_PRICE_MAX_MINOR) {
      fields.price = "Prices are at most 1,000,000.";
    } else {
      priceMinor = parsed;
    }
  }
  let durationMin: number | null = null;
  const length = lengthText.trim();
  if (length !== "") {
    const minutes = Number(length);
    if (
      !WHOLE.test(length) ||
      minutes < OFFER_LENGTH_MIN ||
      minutes > OFFER_LENGTH_MAX
    ) {
      fields.length = `Enter a whole number of minutes from ${OFFER_LENGTH_MIN} to ${OFFER_LENGTH_MAX}.`;
    } else {
      durationMin = minutes;
    }
  }
  if (fields.price || fields.length) {
    return { fields, message: "Check the highlighted fields.", ok: false };
  }
  return { durationMin, ok: true, priceMinor };
}

/** One service a provider offers, with the business's own price and length and this provider's override. */
export interface OfferRow {
  baseDurationMin: number;
  /** The service's own values, shown beside the provider's. */
  basePriceMinor: number;
  /** This provider's values: the override when set, else the service's own. */
  durationMin: number;
  hasOverride: boolean;
  name: string;
  ownDurationMin: number | null;
  /** The provider's own override for each field, or null when the service's applies. */
  ownPriceMinor: number | null;
  priceMinor: number;
  serviceId: string;
}

/**
 * The rows for one provider: the services they offer, in the order the business
 * lists them. A service with no override shows the service's own values.
 */
export function offerRows(
  providerServiceIds: readonly string[],
  services: readonly BookingServicePublic[],
  offers: readonly BookingProviderOffer[]
): OfferRow[] {
  const overrides = new Map(offers.map((offer) => [offer.service_id, offer]));
  return services
    .filter((service) => providerServiceIds.includes(service.id))
    .map((service) => {
      const offer = overrides.get(service.id);
      const ownPriceMinor = offer?.price_minor ?? null;
      const ownDurationMin = offer?.duration_min ?? null;
      return {
        baseDurationMin: service.duration_min,
        basePriceMinor: service.price_minor,
        durationMin: ownDurationMin ?? service.duration_min,
        hasOverride: ownPriceMinor !== null || ownDurationMin !== null,
        name: service.name,
        ownDurationMin,
        ownPriceMinor,
        priceMinor: ownPriceMinor ?? service.price_minor,
        serviceId: service.id,
      };
    });
}

/** The override price as the text a person types back ("" when the service's price applies). */
export function ownPriceText(row: OfferRow): string {
  return row.ownPriceMinor === null ? "" : moneyInput(row.ownPriceMinor);
}
