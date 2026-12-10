"""Linking a contractor to the organisation that owns its uploads (#2926 slice 1)."""

from collections.abc import Callable
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import IntegrityError

from src.janitorial.work import qr
from src.storage import uploads

from .test_cleaner_api import WORK, _roster
from .test_portal_api import BASE, MANAGER, Accounts

# Staff managers who are not scope managers, and a viewer.
STAFF_ONLY = ("janitorial.view", "janitorial.staff.manage")


async def _contractor(client: httpx.AsyncClient, name: str) -> dict[str, object]:
    listed = (await client.get(f"{BASE}/staff")).json()["contractors"]
    return next(row for row in listed if row["name"] == name)


def _put(
    client: httpx.AsyncClient, contractor: dict[str, object], slug: str, **extra: object
) -> object:
    return client.put(
        f"{BASE}/contractors/{contractor['id']}/organisation",
        json={
            "organisationSlug": slug,
            "expectedRevision": contractor["revision"],
            **extra,
        },
    )


@pytest.mark.usefixtures("orgs")
async def test_a_contractor_is_created_with_its_organisation(
    api: Callable[..., httpx.AsyncClient], orgs: dict[str, str]
) -> None:
    async with api(*MANAGER) as client:
        created = await client.post(
            f"{BASE}/contractors",
            json={"name": "CleanCo", "organisationSlug": "cleanco"},
        )
        listed = (await client.get(f"{BASE}/staff")).json()["contractors"]
    assert created.status_code == 201
    assert created.json()["organisationId"] == orgs["cleanco"]
    assert created.json()["organisationSlug"] == "cleanco"
    assert listed[0]["organisationId"] == orgs["cleanco"]


async def test_a_contractor_without_a_slug_has_no_organisation(
    api: Callable[..., httpx.AsyncClient],
) -> None:
    async with api(*MANAGER) as client:
        created = await client.post(f"{BASE}/contractors", json={"name": "CleanCo"})
    assert created.status_code == 201
    assert created.json()["organisationId"] is None
    assert created.json()["organisationSlug"] is None


@pytest.mark.usefixtures("orgs")
async def test_only_scope_managers_and_superusers_may_set_the_organisation(
    api: Callable[..., httpx.AsyncClient],
) -> None:
    async with api(*MANAGER) as client:
        made = (
            await client.post(f"{BASE}/contractors", json={"name": "CleanCo"})
        ).json()
    async with api(*STAFF_ONLY) as client:
        on_create = await client.post(
            f"{BASE}/contractors",
            json={"name": "Other", "organisationSlug": "cleanco"},
        )
        on_put = await _put(client, made, "cleanco")
        plain = await client.post(f"{BASE}/contractors", json={"name": "Plain"})
    async with api("janitorial.view") as client:
        nothing = await _put(client, made, "cleanco")
    assert on_create.status_code == 403
    assert on_put.status_code == 403
    assert plain.status_code == 201  # staff managers still add contractors
    assert nothing.status_code == 403
    async with api(*MANAGER) as client:
        assert (await _contractor(client, "CleanCo"))["organisationId"] is None
        assert (await _contractor(client, "Plain"))["organisationId"] is None


async def test_a_superuser_may_link(
    api: Callable[..., httpx.AsyncClient], orgs: dict[str, str]
) -> None:
    async with api(*MANAGER) as client:
        made = (
            await client.post(f"{BASE}/contractors", json={"name": "CleanCo"})
        ).json()
    async with api(superuser=True) as client:
        linked = await _put(client, made, "cleanco")
    assert linked.status_code == 200
    assert linked.json()["organisationId"] == orgs["cleanco"]


@pytest.mark.usefixtures("orgs")
async def test_an_unknown_inactive_or_blank_slug_is_a_422(
    api: Callable[..., httpx.AsyncClient],
) -> None:
    async with api(*MANAGER) as client:
        made = (
            await client.post(f"{BASE}/contractors", json={"name": "CleanCo"})
        ).json()
        unknown = await _put(client, made, "no-such-organisation")
        inactive = await _put(client, made, "closed-cleaners")
        blank = await _put(client, made, "")
        on_create = await client.post(
            f"{BASE}/contractors",
            json={"name": "Other", "organisationSlug": "no-such-organisation"},
        )
        after = await _contractor(client, "CleanCo")
        names = [
            c["name"] for c in (await client.get(f"{BASE}/staff")).json()["contractors"]
        ]
    assert unknown.status_code == 422
    assert inactive.status_code == 422
    assert blank.status_code == 422
    assert on_create.status_code == 422
    assert after["organisationId"] is None
    assert names == ["CleanCo"]  # the refused create left nothing behind


@pytest.mark.usefixtures("orgs")
async def test_one_contractor_per_organisation(
    api: Callable[..., httpx.AsyncClient],
) -> None:
    async with api(*MANAGER) as client:
        first = (
            await client.post(
                f"{BASE}/contractors",
                json={"name": "CleanCo", "organisationSlug": "cleanco"},
            )
        ).json()
        second = (
            await client.post(f"{BASE}/contractors", json={"name": "Other"})
        ).json()
        clash_put = await _put(client, second, "cleanco")
        clash_create = await client.post(
            f"{BASE}/contractors",
            json={"name": "Third", "organisationSlug": "cleanco"},
        )
        again = await _put(client, first, "cleanco")  # same link: no change
        moved = await _put(client, second, "other-cleaners")
    assert clash_put.status_code == 409
    assert clash_create.status_code == 409
    assert again.status_code == 200 and again.json()["revision"] == first["revision"]
    assert moved.status_code == 200
    async with api(*MANAGER) as client:
        names = [
            c["name"] for c in (await client.get(f"{BASE}/staff")).json()["contractors"]
        ]
    assert names == ["CleanCo", "Other"]


@pytest.mark.usefixtures("orgs")
async def test_a_stale_revision_is_a_409_and_an_unknown_contractor_a_404(
    api: Callable[..., httpx.AsyncClient],
) -> None:
    async with api(*MANAGER) as client:
        made = (
            await client.post(f"{BASE}/contractors", json={"name": "CleanCo"})
        ).json()
        stale = await client.put(
            f"{BASE}/contractors/{made['id']}/organisation",
            json={"organisationSlug": "cleanco", "expectedRevision": 7},
        )
        missing = await client.put(
            f"{BASE}/contractors/{uuid4()}/organisation",
            json={"organisationSlug": "cleanco", "expectedRevision": 1},
        )
    assert stale.status_code == 409
    assert missing.status_code == 404


async def test_linking_is_recorded_in_the_history(
    api: Callable[..., httpx.AsyncClient],
    orgs: dict[str, str],
    fresh_weather_engine: Engine,
) -> None:
    async with api(*MANAGER) as client:
        made = (
            await client.post(f"{BASE}/contractors", json={"name": "CleanCo"})
        ).json()
        linked = await _put(client, made, "cleanco")
    assert linked.json()["revision"] == made["revision"] + 1
    with fresh_weather_engine.begin() as connection:
        rows = list(
            connection.execute(
                text(
                    "SELECT action, changes FROM change_events "
                    "WHERE entity = 'contractor' ORDER BY revision"
                )
            )
        )
    assert [row[0] for row in rows] == ["created", "organisation_linked"]
    assert rows[1][1] == {"organisation_id": [None, orgs["cleanco"]]}


async def test_after_linking_the_cleaner_can_attach_a_photo(
    api: Callable[..., httpx.AsyncClient],
    accounts: Accounts,
    orgs: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def usable(*_a: object, **_k: object) -> bool:
        return True

    monkeypatch.setattr(uploads, "file_is_usable", usable)
    ids = await _roster(api, accounts)
    async with api(*WORK, user_id=ids["maria"]) as client:
        before = (await client.get(f"{BASE}/me/photo-upload")).json()
        visit = (
            await client.post(
                f"{BASE}/me/visits", json={"qrToken": qr.sign_area("GND-A0010")}
            )
        ).json()["id"]
        refused = await client.post(
            f"{BASE}/me/visits/{visit}/photos", json={"fileId": str(uuid4())}
        )
    async with api(*MANAGER) as client:
        contractor = await _contractor(client, "CleanCo")
        assert (await _put(client, contractor, "cleanco")).status_code == 200
    async with api(*WORK, user_id=ids["maria"]) as client:
        after = (await client.get(f"{BASE}/me/photo-upload")).json()
        attached = await client.post(
            f"{BASE}/me/visits/{visit}/photos", json={"fileId": str(uuid4())}
        )
    assert before == {"ready": False, "organisationId": None}
    assert refused.status_code == 409
    assert after == {"ready": True, "organisationId": orgs["cleanco"]}
    assert attached.status_code == 201
    assert attached.json()["organisationId"] == orgs["cleanco"]


async def test_the_link_cannot_change_once_photos_exist(
    api: Callable[..., httpx.AsyncClient],
    accounts: Accounts,
    orgs: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def usable(*_a: object, **_k: object) -> bool:
        return True

    monkeypatch.setattr(uploads, "file_is_usable", usable)
    ids = await _roster(api, accounts)
    async with api(*MANAGER) as client:
        contractor = await _contractor(client, "CleanCo")
        linked = (await _put(client, contractor, "cleanco")).json()
    async with api(*WORK, user_id=ids["maria"]) as client:
        visit = (
            await client.post(
                f"{BASE}/me/visits", json={"qrToken": qr.sign_area("GND-A0010")}
            )
        ).json()["id"]
        await client.post(
            f"{BASE}/me/visits/{visit}/photos", json={"fileId": str(uuid4())}
        )
    async with api(*MANAGER) as client:
        refused = await _put(client, linked, "third-cleaners")
        same = await _put(client, linked, "cleanco")
        other = await _contractor(client, "Other Cleaners")
        free = await _put(client, other, "other-cleaners")
        kept = await _contractor(client, "CleanCo")
    assert refused.status_code == 409
    assert same.status_code == 200  # repeating the current link is not a change
    assert free.status_code == 200  # a contractor with no photos is unaffected
    assert kept["organisationId"] == orgs["cleanco"]
    assert kept["organisationLocked"] is True
    assert free.json()["organisationLocked"] is False


async def test_the_database_itself_refuses_a_second_contractor_for_an_organisation(
    api: Callable[..., httpx.AsyncClient], fresh_weather_engine: Engine
) -> None:
    async with api(*MANAGER) as client:
        await client.post(f"{BASE}/contractors", json={"name": "CleanCo"})
        await client.post(f"{BASE}/contractors", json={"name": "Other"})
    with fresh_weather_engine.begin() as connection:
        connection.execute(
            text(
                "UPDATE contractors SET organisation_id = 'org-x' WHERE name = 'CleanCo'"
            )
        )
    with pytest.raises(IntegrityError), fresh_weather_engine.begin() as connection:
        connection.execute(
            text(
                "UPDATE contractors SET organisation_id = 'org-x' WHERE name = 'Other'"
            )
        )
    with fresh_weather_engine.begin() as connection:  # empty values never collide
        connection.execute(text("UPDATE contractors SET organisation_id = NULL"))


async def test_the_freeze_follows_the_photos_not_where_cleaners_work_now(
    api: Callable[..., httpx.AsyncClient],
    accounts: Accounts,
    orgs: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def usable(*_a: object, **_k: object) -> bool:
        return True

    monkeypatch.setattr(uploads, "file_is_usable", usable)
    ids = await _roster(api, accounts)
    async with api(*MANAGER) as client:
        contractor = await _contractor(client, "CleanCo")
        assert (await _put(client, contractor, "cleanco")).status_code == 200
    async with api(*WORK, user_id=ids["maria"]) as client:
        visit = (
            await client.post(
                f"{BASE}/me/visits", json={"qrToken": qr.sign_area("GND-A0010")}
            )
        ).json()["id"]
        await client.post(
            f"{BASE}/me/visits/{visit}/photos", json={"fileId": str(uuid4())}
        )
    async with api(*MANAGER) as client:
        staff = (await client.get(f"{BASE}/staff")).json()
        maria = next(
            row for row in staff["staff"] if row["userId"] == str(ids["maria"])
        )
        other = next(
            row for row in staff["contractors"] if row["name"] == "Other Cleaners"
        )
        moved = await client.patch(
            f"{BASE}/staff/{maria['id']}",
            json={
                "contractorId": other["id"],
                "role": maria["role"],
                "badgeNo": maria["badgeNo"],
                "active": True,
                "expectedRevision": maria["revision"],
            },
        )
        assert moved.status_code == 200, moved.text
        # CleanCo now has no cleaners, but its organisation still owns the photo.
        stays = await _put(
            client, await _contractor(client, "CleanCo"), "third-cleaners"
        )
        # Other Cleaners employs Maria now, yet owns no photos, so it is not frozen.
        free = await _put(client, other, "other-cleaners")
        kept = await _contractor(client, "CleanCo")
    assert stays.status_code == 409
    assert free.status_code == 200
    assert kept["organisationId"] == orgs["cleanco"]


@pytest.mark.usefixtures("orgs")
async def test_an_organisation_without_janitorial_is_refused(
    api: Callable[..., httpx.AsyncClient],
) -> None:
    async with api(*MANAGER) as client:
        made = (
            await client.post(f"{BASE}/contractors", json={"name": "CleanCo"})
        ).json()
        on_put = await _put(client, made, "plain-bakery")
        on_create = await client.post(
            f"{BASE}/contractors",
            json={"name": "Other", "organisationSlug": "plain-bakery"},
        )
        after = await _contractor(client, "CleanCo")
    assert on_put.status_code == 422
    assert "Barrels Janitor" in on_put.json()["detail"]
    assert on_create.status_code == 422
    assert after["organisationId"] is None


@pytest.mark.usefixtures("orgs")
async def test_a_cleaner_outside_the_linked_organisation_cannot_attach_a_real_upload(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    # Nothing is mocked: storage looks the file up for the contractor's
    # organisation, and the cleaner has no upload there, so it is refused.
    ids = await _roster(api, accounts)
    async with api(*MANAGER) as client:
        contractor = await _contractor(client, "CleanCo")
        assert (await _put(client, contractor, "cleanco")).status_code == 200
    async with api(*WORK, user_id=ids["maria"]) as client:
        visit = (
            await client.post(
                f"{BASE}/me/visits", json={"qrToken": qr.sign_area("GND-A0010")}
            )
        ).json()["id"]
        refused = await client.post(
            f"{BASE}/me/visits/{visit}/photos", json={"fileId": str(uuid4())}
        )
    assert refused.status_code == 422
