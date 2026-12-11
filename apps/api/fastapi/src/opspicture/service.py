"""Ops picture read (ADR-0079 decision 4). Reads only; the handlers write."""

from collections.abc import Sequence

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.organisations import grants
from src.utils.datetime import utc_now

from .models import PictureItem
from .schemas import OpsPicture, PictureItemPublic, PictureSection

#: Section key to the entitlement that feeds it, in display order. A switched-off
#: product leaves its section empty rather than failing the call.
SECTIONS: dict[str, str] = {"aviationmet": "aviationmet", "incidents": "incidents"}


async def read_picture(session: AsyncSession, organisation_id: str) -> OpsPicture:
    """Every section of the organisation's current picture."""
    now = utc_now()
    entitled = await grants.entitled_products(session, organisation_id)
    wanted = [key for key, product in SECTIONS.items() if product in entitled]
    rows: Sequence[PictureItem] = []
    if wanted:
        rows = (
            await session.scalars(
                select(PictureItem)
                .where(
                    PictureItem.organisation_id == organisation_id,
                    PictureItem.active.is_(True),
                    PictureItem.section.in_(wanted),
                    or_(
                        PictureItem.valid_until.is_(None),
                        PictureItem.valid_until > now,
                    ),
                )
                .order_by(PictureItem.occurred_at.desc(), PictureItem.source_id)
            )
        ).all()
    by_section: dict[str, list[PictureItemPublic]] = {key: [] for key in SECTIONS}
    for row in rows:
        by_section[row.section].append(
            PictureItemPublic(
                id=row.source_id,
                title=row.title,
                severity=row.severity,
                occurred_at=row.occurred_at,
                valid_until=row.valid_until,
            )
        )
    return OpsPicture(
        organisation_id=organisation_id,
        generated_at=now,
        sections=[
            PictureSection(
                key=key, enabled=SECTIONS[key] in entitled, items=by_section[key]
            )
            for key in SECTIONS
        ],
    )
