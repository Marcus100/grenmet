# Claim past guest bookings (ADR-0058 decision 1, #2225)

**Status:** Active reference  
**Owner:** Barrels platform  
**Last updated:** 2026-12-02

Moved out of `apps/api/fastapi/src/bookings/AGENTS.md` to keep the Codex instruction chain under its byte budget.

`claims.py`. `GET /bookings/me/claimable` (`bookingsListClaimable`, `BookingClaimableList`, 30 a minute) lists bookings whose contact has the hash of the caller's VERIFIED email and is held by no account in any form (SQL `_offered`); `POST /bookings/me/claim` (`bookingsClaimGuestBookings`, `BookingClaimCreate` 1 to 100 ids, 10 a minute) links the contacts behind them through `contacts.service.claim_by_verified_email`. Both need `RateLimitedOwnAccountUser` (account app session or account token with the usual MFA rules; unverified email 403 `email_verification_required`). Answers carry no address, name, phone or manage link, and a refusal gives no reason (`not_claimable` for another person's booking, an unknown id, a held or erased contact). Claiming links the business's contact, so its other bookings under the same address join My bookings. Idempotent (`already_claimed`); one `claim_guest_bookings` account audit row per claim that linked something. Rewards late credit on claim is not built here. Tests: `test_claim_guest_bookings.py`.
