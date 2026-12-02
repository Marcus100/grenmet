import secrets
import warnings
from typing import Literal, Self

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class AuthConfig(BaseSettings):
    """Auth-domain settings loaded from env. Decoupled from global Settings."""

    model_config = SettingsConfigDict(
        env_file=".env.local",
        env_ignore_empty=True,
        hide_input_in_errors=True,
        extra="ignore",
    )

    API_V1_STR: str = "/api/v1"
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REDIRECT_URI: str = ""
    AUTH_FRONTEND_URL: str = "http://localhost:3000"
    ALLOW_PUBLIC_SIGNUP: bool = True
    # App-scoped sign-in (src/auth/apps.py). Each self-service app has its own
    # sign-in pages, session cookie and Google redirect; see ADR-0016.
    EVENTS_APP_URL: str = "http://localhost:3009"
    EVENTS_GOOGLE_REDIRECT_URI: str = ""
    # Shared with the Events web server; it must present this to redeem a
    # single sign-on code (ADR-0017). Empty disables single sign-on for Events.
    EVENTS_SSO_CLIENT_SECRET: str = ""
    # Staff apps that sign in through auth.barrels.gd (ADR-0017). An empty
    # secret switches single sign-on off for that app.
    GAA_ADMIN_APP_URL: str = "http://localhost:3001"
    GAA_ADMIN_SSO_CLIENT_SECRET: str = ""
    BARRELS_ADMIN_APP_URL: str = "http://localhost:3012"
    BARRELS_ADMIN_SSO_CLIENT_SECRET: str = ""
    # The CAP warning desk at cap.barrels.gd/desk (apps/web/cap). Staff scope:
    # ordinary staff tokens, so the /api/v1/cap/* permission checks apply.
    CAP_APP_URL: str = "http://localhost:3010"
    CAP_SSO_CLIENT_SECRET: str = ""
    HR_APP_URL: str = "http://localhost:3016"
    HR_SSO_CLIENT_SECRET: str = ""
    CMS_APP_URL: str = "http://localhost:3006"
    CMS_SSO_CLIENT_SECRET: str = ""
    # Public sites with "Sign in" (ADR-0017 step 4); members join automatically.
    WEATHER_APP_URL: str = "http://localhost:3003"
    WEATHER_SSO_CLIENT_SECRET: str = ""
    MBIA_APP_URL: str = "http://localhost:3005"
    MBIA_SSO_CLIENT_SECRET: str = ""
    SIGNAL_APP_URL: str = "http://localhost:3004"
    SIGNAL_SSO_CLIENT_SECRET: str = ""
    DOCS_APP_URL: str = "http://localhost:3002"
    DOCS_SSO_CLIENT_SECRET: str = ""
    GMSDASH_APP_URL: str = "http://localhost:3013"
    GMSDASH_SSO_CLIENT_SECRET: str = ""
    BOOKINGS_APP_URL: str = "http://localhost:3015"
    BOOKINGS_SSO_CLIENT_SECRET: str = ""
    # Barrels account (apps/web/account, ADR-0057): a person's profile and
    # security pages, separate from sign-in. Self-service, like the sites.
    ACCOUNT_APP_URL: str = "http://localhost:3018"
    ACCOUNT_SSO_CLIENT_SECRET: str = ""
    # Printix scanner and organiser app (ADR-0061): browser-only, no client secret,
    # so it never takes part in single sign-on. Sign-in is from its own pages.
    PRINTIX_APP_URL: str = "https://scan.barrels.gd"
    # One-time codes by SMS/WhatsApp. "disabled" until a provider is chosen
    # (every message costs money); "console" logs codes for local development.
    PHONE_OTP_PROVIDER: Literal["disabled", "console"] = "disabled"

    # Unset (or empty) resolves to "enforce" in staging and production and to
    # "disabled" locally (owner decision 2026-10-25, issue #501): a privileged
    # account without an enrolled authenticator is refused with
    # ``mfa_enrolment_required``. Set "disabled" explicitly to opt out.
    AUTH_PRIVILEGED_MFA_MODE: Literal["disabled", "enforce"] | None = None
    # How long a step-up (authenticator code re-entered for a high-impact admin action)
    # stays valid, in minutes (ADR-0070 section 3).
    AUTH_STEP_UP_MAX_AGE_MINUTES: int = Field(default=10, ge=1, le=120)
    # Dedicated Fernet keys: first encrypts; remaining keys decrypt during rotation.
    AUTH_TOTP_ENCRYPTION_KEYS: list[str] = []

    SECRET_KEY: str = secrets.token_urlsafe(32)
    # Legacy OAuth2 bearer token (/auth/token). Short-lived by default: the
    # primary web path is the cookie-session (15-min access + 30-day rotating
    # session via /auth/sessions/refresh), so bearer tokens need not be long-lived.
    # Override ACCESS_TOKEN_EXPIRE_MINUTES for non-interactive/service clients if needed.
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    SESSION_ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    SESSION_EXPIRE_DAYS: int = 30
    # A rotated secret replayed within this many seconds is a retry (two tabs, a lost
    # response) and gets a plain 401. After it, the replay ends the session chain (#2193).
    SESSION_REUSE_GRACE_SECONDS: int = 30
    # GAA Admin's host-only session cookie (ADR-0017). Its same-origin proxy
    # forwards it to the cookie-authenticated routes (src/auth/browser.py).
    BROWSER_SESSION_COOKIE_NAME: str = "admin_session"
    # Account lockout (Redis-backed; disabled when REDIS_URL is unset — fail-open).
    # Failed password sign-ins from one client address to one account lock that pair
    # (#2342). Signed-in password and code proofs use the same threshold.
    LOGIN_MAX_FAILED_ATTEMPTS: int = 5
    # Failed sign-ins to one account from any address lock the account everywhere.
    # The old account-wide threshold, so spreading guesses over many addresses buys
    # no more than before; the per-address lock above only tightens.
    LOGIN_MAX_FAILED_ATTEMPTS_PER_ACCOUNT: int = 10
    LOGIN_LOCKOUT_SECONDS: int = 900
    LOGIN_FAILURE_WINDOW_SECONDS: int = 900
    ENVIRONMENT: Literal["local", "staging", "production"] = "local"
    # bcrypt cost factor. 12 is the modern recommended minimum and is
    # enforced as a floor outside local; test runs lower it (BCRYPT_ROUNDS=4)
    # because each hash+verify at cost 12 costs ~440ms, which dominated CI.
    BCRYPT_ROUNDS: int = 12

    @field_validator("AUTH_PRIVILEGED_MFA_MODE", mode="before")
    @classmethod
    def _empty_mfa_mode_is_unset(cls, value: object) -> object:
        return None if value == "" else value

    def _check_default_secret(self, var_name: str, value: str | None) -> None:
        if value == "changethis":
            message = (
                f'The value of {var_name} is "changethis", '
                "for security, please change it, at least for deployments."
            )
            if self.ENVIRONMENT == "local":
                warnings.warn(message, stacklevel=1)
            else:
                raise ValueError(message)

    def _validate_secret_strength(self, var_name: str, value: str | None) -> None:
        if self.ENVIRONMENT == "local":
            return
        if not value:
            raise ValueError(
                f"{var_name} is required in {self.ENVIRONMENT} environment"
            )
        min_lengths = {"SECRET_KEY": 32}
        min_length = min_lengths.get(var_name, 8)
        if len(value) < min_length:
            raise ValueError(
                f"{var_name} must be at least {min_length} characters long "
                f"(current: {len(value)} characters)"
            )
        if value.isdigit():
            raise ValueError(f"{var_name} cannot be only numbers")
        if value.isalpha():
            raise ValueError(f"{var_name} cannot be only letters")
        weak_passwords = ["password", "123456", "admin", "test", "secret"]
        if value.lower() in weak_passwords:
            raise ValueError(f"{var_name} uses a common weak password")

    @model_validator(mode="after")
    def _check_lockout_policy(self) -> Self:
        for name in (
            "LOGIN_MAX_FAILED_ATTEMPTS",
            "LOGIN_MAX_FAILED_ATTEMPTS_PER_ACCOUNT",
            "LOGIN_LOCKOUT_SECONDS",
            "LOGIN_FAILURE_WINDOW_SECONDS",
        ):
            if getattr(self, name) < 1:
                raise ValueError(f"{name} must be at least 1")
        if self.LOGIN_MAX_FAILED_ATTEMPTS_PER_ACCOUNT < self.LOGIN_MAX_FAILED_ATTEMPTS:
            raise ValueError(
                "LOGIN_MAX_FAILED_ATTEMPTS_PER_ACCOUNT must be at least "
                "LOGIN_MAX_FAILED_ATTEMPTS: the account-wide lock is the looser one"
            )
        return self

    @model_validator(mode="after")
    def _enforce_auth_secrets(self) -> Self:
        # Outside local, refuse the generated ephemeral default. The default is
        # cryptographically strong, so it passes every check below — which would
        # silently hide a missing SECRET_KEY env var. An ephemeral key differs
        # per worker and per restart, invalidating all tokens. Require it explicitly.
        if self.ENVIRONMENT != "local" and "SECRET_KEY" not in self.model_fields_set:
            raise ValueError(
                f"SECRET_KEY must be set explicitly in the {self.ENVIRONMENT} "
                "environment; refusing to fall back to the generated ephemeral default."
            )
        self._check_default_secret("SECRET_KEY", self.SECRET_KEY)
        self._validate_secret_strength("SECRET_KEY", self.SECRET_KEY)
        if self.ENVIRONMENT != "local" and self.BCRYPT_ROUNDS < 12:
            raise ValueError(
                f"BCRYPT_ROUNDS must be at least 12 in the {self.ENVIRONMENT} "
                f"environment (got {self.BCRYPT_ROUNDS}); a lowered cost factor "
                "is a test-only optimisation."
            )
        if self.AUTH_PRIVILEGED_MFA_MODE is None:
            self.AUTH_PRIVILEGED_MFA_MODE = (
                "disabled" if self.ENVIRONMENT == "local" else "enforce"
            )
        if (
            self.AUTH_PRIVILEGED_MFA_MODE == "enforce"
            and not self.AUTH_TOTP_ENCRYPTION_KEYS
        ):
            raise ValueError(
                "Privileged MFA enforcement requires AUTH_TOTP_ENCRYPTION_KEYS"
            )
        from src.utils.secret_box import validate_keys

        validate_keys(self.AUTH_TOTP_ENCRYPTION_KEYS, "AUTH_TOTP_ENCRYPTION_KEYS")
        return self


# Global auth settings instance
auth_settings = AuthConfig()
