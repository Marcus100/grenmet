# commerce domain — agent context

**Owner:** Barrels platform. Shared Commerce core for Shop Keeper and Salesbus (ADR-0063). Read ADR-0063 before changing it.

## Built (slices 0 and 1)
- Schema `commerce`:
  - `product`: name unique per organisation, `base_unit`, `zero_rated` (default false), `favourite_position` (NULL = not a favourite, >= 1).
  - `price`: history in integer minor units, XCD, `effective_from`.
  - `product_unit`: a way of counting a product (for example a case of 24) with an optional barcode. Client-supplied `id` (primary key), barcode unique per organisation.
  - `settings`: one row per organisation (VAT registration off by default, `standard_rate_bp` 1500, registration number). Absent row means the defaults.
- Routes `/api/v1/commerce/org/...`:
  - products: list, get, create, `PATCH` (zero-rated), prices (add, list);
  - favourites: `PUT`/`DELETE` on a product, `GET /favourites`;
  - units: `POST` (client ID; same body returns 200, different body 409 `id_reused`), `GET`;
  - `GET /barcodes/{barcode}` (product and unit in this organisation);
  - `GET`/`PUT /settings`.
- Keys (organisation-bound, ADR-0044):
  - `commerce.sell`: reads of products, favourites, units, barcodes and settings.
  - `commerce.catalogue.manage`: product, price, unit and favourite writes.
  - `commerce.settings.manage`: saving settings.
  - Owners and admins hold them implicitly. No role bundle grants them yet.
- Access uses `grants.has_org_permission` (`dependencies.py`), which also requires the `commerce` entitlement row. `commerce` is not in `entitlements.PRODUCTS` (ADR-0029). Only a direct `org.organisation_app` row enables an organisation today.
- Writes that create something require `Idempotency-Key` (ADR-0026). Units also take a client ID.
- **Shop Keeper app sessions (slice 9):** `get_commerce_org_context` (`dependencies.py`)
  admits an account session, or a `shopkeeper` app session (`app.shopkeeper.access`). An app
  session also needs the organisation entitled to `shopkeeper` (`org.organisation_app`), or it is
  refused with 403. Any other app's token is 401.
- `GET /api/v1/commerce/me/organisations` (`me_router.py`, `commerceListMyOrganisations`): the
  caller's own active memberships in active organisations entitled to commerce, with the role.
  An app session sees only organisations also entitled to `shopkeeper`. Names no other organisation.
- VAT: `vat.py` is pure integer arithmetic. Line VAT is round(price x rate / (1 + rate)), half up. Receipts show none unless registered and not zero-rated. Receipts do not exist yet (#2517).

## Invariants
- Every query filters on `organisation_id` in SQL. Another organisation's object is 404, never 403. A client ID that exists in another organisation is `id_reused` (409), with the same message as a different body; a composite key would close that (accepted risk, PR #2532).
- Unit insert maps only the named constraints: the client-ID primary key to `id_reused`, the barcode constraint to barcode-taken, and a missing product to 404. Any other error propagates.
- `price` is append-only: trigger `price_append_only` refuses UPDATE, and refuses DELETE unless the organisation is gone (erasure cascade).
- `effective_from` is within 1 year back or 5 years ahead (422). A second price at the same instant is 409.
- `price.created_by` has no foreign key, so user erasure never updates a price.
- Money: integer minor units, 0 to 10^10, XCD. Strict wire types.
- Barcodes: 4 to 32 characters of letters, digits, dots and dashes (`BARCODE_PATTERN`, shared by the schema and the path).
- No superuser bypass. Services flush; routers commit.

## Not built yet (ADR-0063 section 7)
Stock ledger, till sessions, sales and receipts, credit, devices, links and trade documents, support grants, `shopkeeper` app registration, role bundles for commerce.

## Decisions for the owner (allowed today)
- VAT registration can be saved without a registration number.
- Duplicate favourite positions are allowed (the grid breaks ties by name).

## Tests
`tests/commerce/`: routes and price rules (`test_catalogue_routes.py`), units and barcodes (`test_units_barcodes.py`), favourites and settings (`test_favourites_and_settings.py`), key enforcement (`test_permissions.py`), VAT arithmetic and property tests (`test_vat.py`), tenancy inventory and a cross-organisation case per `/commerce/org` operation (`test_tenancy.py`; add a row to `OPERATIONS` for each new route), trigger and erasure cascade (`test_price_append_only.py`), the picker and app-session rules (`test_shop_session.py`).
