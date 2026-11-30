/**
 * Profile fields the API keeps when a write leaves them out
 * (`KEPT_UNLESS_NAMED` in `apps/api/fastapi/src/bookings/service.py`;
 * `profile-kept-fields.test.ts` checks the two agree). A settings section that
 * leaves them out of its body cannot write back a value another person changed
 * since the read. Every field not listed here is still sent from the stored
 * profile, because the API resets a missing one to its default.
 */
export const KEPT_BY_API_UNLESS_NAMED: readonly string[] = [
  "contact_phone",
  "contact_whatsapp",
  "contact_instagram",
  "contact_email",
  "add_ons_enabled",
  "payment_at_booking",
  "deposit_payment_link",
  "pending_expiry_hours",
  "max_open_per_customer",
  "reminder_lead_hours",
  "deposit_mode",
  "deposit_percent",
  "deposit_fixed_minor",
  "deposit_min_price_minor",
  "deposit_non_refundable",
  "booking_policy",
  "about",
  "deposit_collection",
  "deposit_instructions",
  "deposit_hold_minutes",
  "late_fee_minor",
  "late_grace_min",
  "brand_color",
  "logo_file_id",
  "cover_file_id",
  "business_type",
  "listed",
  "category",
  "short_description",
  "city",
];
