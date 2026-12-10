"""Cancel and expire have their own keys, split from publish (#3424)."""

from collections.abc import Callable
from typing import Any

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.permissions import DEFAULT_ROLES, LATE_BUNDLE_KEYS
from src.cap.exceptions import CapStateError
from src.cap.schemas import CapAlertAction, CapAlertCreate
from src.cap.service import cancel_alert, create_alert, expire_alert
from src.exceptions import AppException
from tests.cap import test_cap_state_machine as machine
from tests.factories import assign_role, make_role_with_permission, make_user

NEW_KEYS = ("cap.alert.cancel", "cap.alert.expire")


def _role_keys() -> dict[str, set[str]]:
    keys = {name: set(bundle) for name, (_d, bundle) in DEFAULT_ROLES.items()}
    for role_name, key in LATE_BUNDLE_KEYS:
        keys[role_name].add(key)
    return keys


def test_every_default_role_holding_publish_also_holds_cancel_and_expire() -> None:
    holders = {n: k for n, k in _role_keys().items() if "cap.alert.publish" in k}
    assert {"cap-publisher", "cap-duty-supervisor", "cap-admin"} <= set(holders)
    for name, keys in holders.items():
        assert set(NEW_KEYS) <= keys, name


@pytest.mark.parametrize(
    ("action", "own_key"),
    [(cancel_alert, "cap.alert.cancel"), (expire_alert, "cap.alert.expire")],
)
async def test_publish_alone_no_longer_cancels_or_expires(
    db_async: AsyncSession, action: Callable[..., Any], own_key: str
) -> None:
    author = await make_user(db_async, superuser=True)
    alert = await create_alert(
        session=db_async,
        current_user=author,
        payload=CapAlertCreate.model_validate(machine._VALID_PAYLOAD_DICT),
    )
    publish_only = await make_user(db_async)
    role, _ = await make_role_with_permission(db_async, "cap.alert.publish")
    await assign_role(db_async, user=publish_only, role=role)
    with pytest.raises(AppException) as refused:
        await action(
            session=db_async,
            current_user=publish_only,
            alert_id=alert.id,
            payload=CapAlertAction(note="test"),
        )
    assert refused.value.status_code == 403

    holder = await make_user(db_async)
    role, _ = await make_role_with_permission(db_async, own_key)
    await assign_role(db_async, user=holder, role=role)
    # Past the permission check; the draft alert is refused on state, not access.
    with pytest.raises(CapStateError):
        await action(
            session=db_async,
            current_user=holder,
            alert_id=alert.id,
            payload=CapAlertAction(note="test"),
        )
