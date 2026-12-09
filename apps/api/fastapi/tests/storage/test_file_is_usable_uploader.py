"""``file_is_usable`` can also require the uploader (#2892): an organisation's other
member's upload id is not accepted for someone else's record."""

import uuid
from datetime import timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from src.organisations.models import MembershipRole
from src.storage import uploads
from src.storage.models import OrgUpload, UploadStatus
from src.utils.datetime import utc_now
from tests.factories import make_user
from tests.organisations.support import make_org


async def test_the_uploader_can_be_required(db_async: AsyncSession) -> None:
    owner = await make_user(db_async)
    other = await make_user(db_async)
    org = await make_org(
        db_async,
        "Uploader Co",
        members=((owner, MembershipRole.OWNER), (other, MembershipRole.MEMBER)),
        apps=("janitorial",),
    )
    upload_id = uuid.uuid4()
    now = utc_now()
    db_async.add(
        OrgUpload(
            id=upload_id,
            organisation_id=org.id,
            app="janitorial",
            purpose="janitorial-photo",
            object_key=f"org/{org.id}/janitorial/janitorial-photo/{upload_id}.jpg",
            content_type="image/jpeg",
            size_bytes=10,
            status=UploadStatus.COMPLETE.value,
            created_by_user_id=owner.id,
            created_at=now,
            expires_at=now + timedelta(minutes=15),
            completed_at=now,
        )
    )
    await db_async.commit()
    base = {"organisation_id": org.id, "purpose": "janitorial-photo"}
    assert await uploads.file_is_usable(upload_id, **base)
    assert await uploads.file_is_usable(upload_id, uploader_id=owner.id, **base)
    assert not await uploads.file_is_usable(upload_id, uploader_id=other.id, **base)
