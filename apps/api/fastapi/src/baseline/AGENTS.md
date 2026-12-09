# baseline domain — agent context

**Owner:** Barrels platform (production bootstrap), with GAA organisation data.

- HR Setup and production bootstrap: staff onboarding and offboarding, organisation root, departments, grades (`gaa-organisation.json`, `gms-grades.json`), catalogue seeding, product access, the GAA organisation chart routes (`governance_router.py`). Access reviews, effective access and role permission edits are auth's (`src/auth/routers/governance.py`); the setup action log is `src.audit.models.SetupAudit`; staff credentials, organisation chart tables, GMS department ids and the readiness checks are the staff directory's (`src/staff`).
- **HR onboarding:** mailbox provisioning never changes account security; staff approval accepts verified email or audited activation. See `docs/operations/staff-onboarding.md`.
- Seeds must be idempotent and safe to re-run on production; never reset or delete existing records.
- One-off seed markers are `SetupStep` rows (`src/setup_steps.py`, kernel); permission seeding lives in `src/auth/permissions.py`.
- Imports no product (#2873): product defaults come through `setup_hooks.py` (HR registers GAA pay items and department approval workflows in `src/hr/baseline_setup.py`). Leave balance setup routes live in `src/hr/leave/opening_balances*.py`, workflow settings routes in `src/hr/workflow/setup_router.py`. Baseline owns employment status changes (`employment_status.py`, which end role assignments) and the staff fact checks (`staff_validation.py`); HR imports them from here.
- **HR setup access:** `/hr/setup/*` routes need `hr.setup.manage` (`HrSetupUser`). The key is global and sits in the `hr-admin` bundle, but it is used per organisation: `require_setup_organisation(session, actor, *organisation_ids)` in `service.py` admits a non-superuser only for organisations where they hold it through a live assignment (`setup_organisation_ids`). Role bundles and product-access policies stay `AdminUser` (superuser only). `LATE_BUNDLE_KEYS` in `permissions.py` gives the key to existing `hr-admin` roles once (marker `bundle:hr-admin:hr.setup.manage`). Tests: `tests/baseline/test_hr_setup_scope.py`.
- Offboarding (`service.offboard`) a superuser needs a superuser caller with two-step sign-in (#1491); the last-superuser 409 is generic on this route. Detail: `docs/operations/superuser-invitations.md`.
- Tests: `tests/baseline/` (approval safety, catalogue, department seed, governance, product access).
- Related: `scripts/seed_catalogues.py`, `scripts/seed_gaa_organisation.py`, `docs/operations/production-baseline.md`.
