"""Schemas for the admin-zone roles, role grants and people routes (ADR-0070)."""

import uuid
from typing import Literal

from pydantic import Field

from src.auth.schemas import RolePublic
from src.models import BaseModel, UtcDateTime

PersonStatus = Literal["active", "inactive", "pending"]


class AdminRolePublic(RolePublic):
    """A role definition with what the roles screen shows beside it."""

    permission_keys: list[str]
    holder_count: int


class AdminRoleHolderGrant(BaseModel):
    """Result of granting or revoking a plain role link."""

    user_id: uuid.UUID
    role_id: uuid.UUID
    granted: bool


class AdminPersonOrganisation(BaseModel):
    organisation_id: str
    name: str
    membership_role: str
    membership_status: str


class AdminPersonPublic(BaseModel):
    """One person row for the admin people screen. Contains no secrets, password
    hashes, phone numbers or authenticator data."""

    id: uuid.UUID
    full_name: str
    email: str
    status: PersonStatus
    is_superuser: bool
    organisations: list[AdminPersonOrganisation] = Field(default_factory=list)
    role_names: list[str] = Field(default_factory=list)
    created_at: UtcDateTime
    last_login_at: UtcDateTime | None = None
