"""Read an optional ``SecretStr`` setting as plain text, only where it is used."""

from pydantic import SecretStr


def secret_value(value: SecretStr | None) -> str:
    """The secret's text, or "" when the setting is unset."""
    return value.get_secret_value() if value is not None else ""
