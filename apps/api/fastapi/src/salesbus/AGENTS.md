# salesbus module — agent context

**Owner:** Barrels platform. Product module (ADR-0077, `src/module_layers.py`): the distributor van app (ADR-0063, MVP #2669). Split out of `commerce` in #2996; a pure move.

## What it owns
- Routes `/api/v1/commerce/org/salesbus/...` (URL prefix, tag `commerce` and table names are unchanged), mount `salesbus.org` in `register.py`.
- Tables `commerce.salesbus_route`, `_route_stop`, `_run`, `_visit`, `_visit_line` (schema stays `commerce`; no migration).
- Files: `router.py`, `service.py`, `models.py`, `schemas.py`, `constants.py`, `exceptions.py`.

## Invariants
- Imports the platform (`commerce` for products, units, permissions and app-session rules; `contacts`; `organisations`), never another product. `commerce` never imports `salesbus`.
- The keys `commerce.vans.manage`, `commerce.vans.drive` and `app.salesbus.access` are still declared in `src/commerce/register.py` (keys are unchanged; the catalogue order stays as it was). The `commerce-van-driver` bundle lives in `organisations/role_bundles.py`.
- Every query filters on `organisation_id`; another organisation's object is 404. Visits are idempotent by client ID and request hash; one run per route per Grenada date; one visit per stop per run.
- Every route picks its apps through `require_commerce_permission(*keys, apps=...)`.
- Services flush; routers commit. Rules in detail: `src/commerce/AGENTS.md` (section Salesbus MVP).

## Tests
`tests/salesbus/`: routes and rules (`test_salesbus.py`), tenancy inventory (`test_salesbus_tenancy.py`), app sessions (`test_salesbus_session.py`), driver role grants (`test_van_driver_grants.py`). `tests/commerce/test_tenancy.py` skips the Salesbus prefix.
