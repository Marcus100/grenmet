# auth domain — agent context

**Owner:** Barrels platform. Consumed by every app through `packages/auth` and the generated client.

**Full specifications and dated decisions: `docs/api/auth-decisions.md`** (same headings as this file's old sections: account deletion, Google sign-up, sign-in setup, account apps (join and leave), connected apps, profile photos, email verification gates, staff ops keys, privileged MFA, ended employment, passwordless sign-up limits). Read the matching section before changing that behaviour.

## What lives here
- Users, roles, permissions, assignments (`models.py`, `routers/`), 2FA/TOTP (`totp.py`, `routers/twofa.py`, at `/auth/users/me/security/2fa`), lockout, devices, account security.
- `service.py` holds user writes, `authenticate`, `set_password`, `update_password`; the rest is split and re-exported via `service.__all__`: `user_queries.py`, `eligibility.py`, `totp_enrolment.py`, `sessions.py`, `roles.py`, `assignments.py`. Imports point one way (`sessions` ← `eligibility`, `user_queries`; `assignments` ← `roles`); never import `service` from these. Tests patch `service.verify_password_async`, so functions calling it, and ones logging through `service`'s logger, stay in `service.py`.
- Sign-in flows: `modern.py`, `modern_service.py` (email codes, Google, password setup, recovery codes); sessions, tokens, passwords in `routers/login.py` (`/auth/sessions*`, `/auth/token`, `/auth/staff/me`, `/auth/password/{recovery,reset}`); browser sessions `browser.py` (ADR-0002); app-scoped sign-in `apps.py`, `app_router.py`, `app_service.py`, `app_dependencies.py`, `otp.py` (ADR-0016) and handoff (ADR-0017).
- Authorization: `policy.py` (`has_permission`, `require_permission`, `can_act_on_user`), `access.py`, `routers/governance.py`, `role_configuration.py`. Organisation scope: `organisation_scope.py` (`require_organisation_permission`, `department_for`, `resolve_organisation`; HR re-exports, #2873; tests `tests/auth/test_organisation_scope.py`).
- Profile photos (`src/profile_images`, #1303): own manifest, model `UserImage` is auth's; rules in the doc.

## Invariants
- **Account deletion is anonymisation (ADR-0058 s7, #1375):** `service.delete_user` never removes the `user` row; it anonymises, revokes, removes role links, audits `account_deletion`. Products clear their data via `Domain.account_deletion` steps (`account_deletion.py`); auth imports no product. Rules: `docs/security.md` "Account deletion (anonymisation)".
- **Passwords max 72 bytes (bcrypt 5):** every new-password field is `Annotated[str, BcryptSafe]`; login and verification fields must not use it; `verify_password` never raises and cuts to 72 bytes. Tests `test_password_length.py`.
- **Email verification never gates access;** a code sign-in is the verification and sets `email_verified_at`. Admin approval never sets it. Gates by ADR-0018: doc.
- **Every auth route lives under `/api/v1/auth`;** no new top-level prefixes or aliases; never put an email or personal data in a path.
- **Google sign-up (#2513):** `google_complete` never creates a duplicate; linking an existing address follows `_retire_unverified_password` and the `hd` rule; `NO_GOOGLE_ACCOUNT_DETAIL` is pinned in `apps/web/auth/src/lib/google-failure.ts`.
- **Joining (#3081):** `handoff_redeem` grants the role after its state check; staff Join records an access request; CMS cannot be joined; `account` is granted on first sign-in.
- **Sign-in setup (`sign_in_setup.py`):** 24-hour one-use link issued by a `user.manage` manager in scope; never a shared password; never sets `email_verified_at` or writes `account_activation`; the privilege ceiling is enforced at issue and confirm; MFA-verified session required; the reason is a `sensitive` audit field. Tests `test_sign_in_setup.py`.
- **Usernames:** writes only through `usernames.py`; `update_user` refuses a rename.
- **Superuser status:** only by invitation (ADR-0059), never by `POST`/`PATCH /auth/users` (403); superuser-only actions are enforced in routes, not by a key. **CMS access** (`User.cms_access`) is superuser-managed.
- **Permissions:** each module declares its keys in its manifest (`Domain.permissions`); `permissions.py` collects `PERMISSIONS` and `DEFAULT_ROLES`. Every key passed to `require_permission` must be declared (`tests/test_permission_manifests.py`, `tests/auth/test_permission_registry.py`); `test_permission_catalogue_snapshot.py` freezes keys and grants (`PERMISSION_CATALOGUE_UPDATE=1` rewrites). Key names `<entitlement>.<resource>.<action>` (`test_permission_key_naming.py`); a key whose `risk` is not `standard` is two-step (`test_two_step_keys.py`). `policy.can` is the one decision function (ADR-0080 S1). Match on `Permission.key` only. Keys with `binding="organisation"` are denied by `has_permission` and resolve through `organisations.grants` (API-key scope aliases resolve through API-key scopes, ADR-0029).
- **Tokens:** PyJWT only. Mint access tokens via `sessions.issue_access_token_for_user`, verify via `utils.decode_access_token`. App-scoped tokens carry an `app` claim: `get_current_user` must refuse them and app routes use `app_user(key)`/`optional_app_user(key)`. Only a non-app-scoped account session may start a handoff; redeem needs the app's `client_secret`; `browser.get_cookie_user` refuses app-scoped sessions.
- **Privileged MFA:** `AUTH_PRIVILEGED_MFA_MODE` resolves to `enforce` outside local; see the doc. **Ended employment** ends every role assignment in the organisation where it ended (`policy.assignment_in_effect_clause` matches the employment record to each assignment's organisation; every scope incl. SELF; a deactivated account loses all except the SELF-scope `staff` role), except the SELF-scope `staff` role and `account-member`, which stays only while the account is active (#2361).
- Staff-role and owner/admin gates accept admin-activated accounts as verified (ADR-0018, doc).
- Phone code delivery stays `disabled` in production until a provider is approved. Rate-limited endpoints use `src.rate_limit.limiter`; keep limits on every new unauthenticated route; mail limits key on `rate_limit.mail_limit_address`. The app handoff redeem keys on `rate_limit.handoff_redeem_address` (a valid trusted-web pair names the visitor, so a Cloudflare Worker host does not share one bucket); every other `/auth` route ignores `X-Visitor-IP`.
- Any code path that changes `User.email` or deletes a user calls `contacts.service.unlink_account` through the service (ADR-0058, #1384). Any new path changing `user.email` to a new real address must also call `totp_enrolment.ensure_email_change_allowed` (anonymisation writes a placeholder without it) and re-set `email_verification_required` (detail: `docs/api/auth-decisions.md`).
- Activation uses hashed, expiring, one-use challenges; audit events carry no secrets (`docs/operations/staff-onboarding.md`). Step-up and passkeys as two-step (`second_factor.py`, `passkeys/two_step.py`; never for superusers): `docs/security.md`. First password: `password_add.py` docstring.

## Change checklist
- New permission: declare in its module's manifest (three-part name, `risk`, `entitlement` for an organisation key) and update the snapshot.
- Session/cookie behaviour: verify `packages/auth`, `apps/web/auth` and every delegating app (root Blast-Radius).
- Route changes: `openapi.json`, client regen, `pnpm generate:api-routes`; `docs/api/contracts.md` when the behaviour is described there.
- Behaviour listed in `docs/api/auth-decisions.md`: change that doc in the same PR.

## Tests
`tests/auth/` (routers, 2FA, lockout, devices, modern auth, token TTL, user management, permission registry); `tests/profile_images/`. Related: ADR-0002, `packages/auth/AGENTS.md`, `apps/web/auth/AGENTS.md`, `docs/security.md`.
