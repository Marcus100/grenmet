/**
 * The Terms and Privacy Notice this build shows, and where they are published (#3419).
 *
 * `TERMS_VERSION` and `PRIVACY_VERSION` must equal `CURRENT_TERMS_VERSION` and
 * `CURRENT_PRIVACY_VERSION` in `apps/api/fastapi/src/auth/terms.py`; the API test
 * `tests/auth/test_terms_versions_match_web.py` fails when they drift. Change both in
 * the same pull request that publishes the new text, and every account sees the
 * one "Agree" screen at its next sign-in.
 */
export const TERMS_VERSION = "2026-12-10";
export const PRIVACY_VERSION = "2026-12-10";

export const TERMS_URL = "https://barrels.gd/terms";
export const PRIVACY_URL = "https://barrels.gd/privacy";

/** The versions sent with a sign-up so the API records what the person agreed to. */
export const agreedVersions = {
  privacy_version: PRIVACY_VERSION,
  terms_version: TERMS_VERSION,
} as const;
