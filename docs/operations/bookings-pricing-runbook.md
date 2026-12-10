# Bookings pricing: owner runbook (#2898)

**Status:** Active runbook (owner actions; nothing here has been applied yet)  
**Owner:** Barrels platform  
**Last updated:** 2026-12-10

Agents never touch live Stripe; these steps are the owner's. Amounts: `apps/api/fastapi/src/billing/bookings_pricing.py` (ADR-0065 amendment, 10 Dec 2026).

## Change the live Stripe prices

Do this after slice 2 ships the Stripe wiring, and not before the email notice below.

1. Check test mode first: create the three prices in Stripe test mode and run a checkout.
2. In the live dashboard (NZ account), on the Bookings product create three recurring
   monthly XCD prices: base 2000 minor units; per extra staff login 1000 (used as the
   subscription item quantity, staff logins minus one); Premium add-on 3000.
3. Put the new price ids in the production `BILLING_STRIPE_PRICES` secret as slice 2
   documents, then redeploy. Do not edit or delete the old price: existing subscriptions
   keep it until they are moved.
4. Move every subscription to the new items in one pass (everyone moves at once), with
   proration off, effective from the next invoice.
5. Check the first new invoice for a two-login business and a Premium one.

## Notice before the first new invoice

Who pays more: teams with three or more logins (XCD 20 + 10 for each login beyond
the first, against the old flat 30). Nobody else, unless they choose Premium: a
one-login business pays XCD 20, down from 30, and a two-login one pays 30, the same.
Email reminders, brand colour and the waitlist stay in the base plan; nothing that
exists today is gated. Send every Bookings business owner an email
at least 14 days before the first new invoice, stating the new prices and the date.
Do not move subscriptions before the notice date.
