"""Aviation met (ADR-0079 decision 5, issue #2884). Notes for anyone changing it.

The Met desk's regulated products. First slice: aerodrome warnings and wind-shear
warnings (ICAO Annex 3 sections 7.3 and 7.4), with their second-person check and
transmission log. The airport forecast lifecycle follows.

- Organisation scoped: entitlement ``aviationmet``, routes in the ``org`` zone
  only, each behind one ``aviationmet.*`` organisation key; no superuser bypass;
  every lookup filters on the organisation in SQL. GMS owns the data (ADR-0033).
- Tables in the ``aviationmet`` schema (migration ``2026-12-09_aviationmet.py``):
  ``warning`` and ``transmission``. A warning is stored as structured data;
  ``rendering.py`` writes the text form from it, and the text sent is kept on the
  record at issue. IWXXM and CAP come later from the same record.
- Lifecycle (``transitions.py``): draft, checked, issued, then cancelled or
  expired. Only a draft is edited. A second person checks it (not its drafter);
  the issuer is never the checker. Every status write is in ``transitions.py``.
- Issue and cancel each write, in the caller's transaction, one transmission-log
  row and one outbox row (topics ``met.aerodrome_warning.issued`` and
  ``.cancelled``, ``met.wind_shear_warning.issued`` and ``.cancelled``). Nothing
  drains those topics yet: the ops picture and department apps consume them in
  later slices. They are plain outbox topics, not integration events, because
  ``src/integration_events.py`` requires an event name to start with the module
  name and writes no row until some module consumes it.
- Expiry: ``service.expire_overdue`` moves issued warnings past their ``valid_to``
  to ``expired``; no worker job calls it yet, and listing active warnings filters
  on the time, so a late sweep never shows an ended warning as active.
- Not built yet: amendment (``.amended``), recipients and real channels (GMS has
  not given thresholds or recipients), the eRegister observation lookup,
  forecast verification, IWXXM and CAP rendering, web screens (#2885).
"""
