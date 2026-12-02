"""A reset or verification link works once (issue #2342).

A second use gets the same error as any spent or unknown link, and changes nothing.
"""

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth import modern_service
from src.auth.utils import verify_password_async
from src.rate_limit import limiter
from tests.factories import make_user

RESET = "/api/v1/auth/password/reset"
CONFIRM = "/api/v1/auth/password/setup/confirm"
SPENT = {"detail": "Link expired or already used. Request a new link."}
FIRST = "first-new-password-2342"
SECOND = "second-new-password-2342"


@pytest.fixture(autouse=True)
def no_route_limits(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(limiter, "enabled", False)


@pytest.mark.parametrize(
    ("purpose", "path"),
    [("password-reset", RESET), ("email", CONFIRM)],
)
async def test_a_link_used_twice_fails_the_same_way_and_changes_nothing(
    async_client, db_async: AsyncSession, purpose: str, path: str
) -> None:
    user = await make_user(db_async)
    token = await modern_service.issue(
        db_async, purpose, user_id=user.id, data={"email": user.email}
    )
    await db_async.commit()

    first = await async_client.post(path, json={"token": token, "new_password": FIRST})
    assert first.status_code == 200
    second = await async_client.post(
        path, json={"token": token, "new_password": SECOND}
    )
    unknown = await async_client.post(
        path, json={"token": "x" * 43, "new_password": SECOND}
    )
    assert second.status_code == unknown.status_code == 400
    assert second.json() == unknown.json() == SPENT

    await db_async.refresh(user)
    assert await verify_password_async(FIRST, user.hashed_password)
    assert not await verify_password_async(SECOND, user.hashed_password)
