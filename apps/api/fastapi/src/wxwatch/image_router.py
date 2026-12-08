"""Authenticated access to private weather image objects, without cross-domain table access.

Lives in wxwatch, whose images it serves; it uses storage (a platform module)
for object access (#2873: storage imports no product)."""

import re
from uuid import UUID

from fastapi import APIRouter, Request, Response
from fastapi.responses import FileResponse, RedirectResponse, StreamingResponse

from src.auth.browser import BrowserUser
from src.dependencies import SessionDep
from src.exceptions import NotFoundError
from src.models import ApiError
from src.openapi_responses import (
    AUTHENTICATED,
    BAD_REQUEST,
    NOT_FOUND,
    RateLimitedBody,
)
from src.rate_limit import account_address, limiter
from src.storage import service
from src.storage.dependencies import ImageViewer
from src.storage.exceptions import (
    InvalidImagePathError,
    ObjectStorageNotConfiguredError,
)
from src.streaming import release_before_streaming
from src.wxwatch import assets
from src.wxwatch.config import wxwatch_settings
from src.wxwatch.dependencies import ImageSession

router = APIRouter(prefix="/wxwatch", tags=["weather-images"])
_SAFE_CHARS = re.compile(r"[A-Za-z0-9_./() +%-]+")
_IMAGE_SUFFIXES = (".png", ".jpg", ".jpeg", ".gif", ".webp")
#: Signed image links per signed-in account (#2346). Gallery pages and loops load
#: many frames at once, so the limit is generous; it stops one account signing
#: links without end, which the shared per-address default limit cannot. The fixed
#: scope counts every image path in one bucket (slowapi counts per path otherwise).
IMAGE_LINK_LIMIT = "600/minute"


def _is_safe_image_path(path: str) -> bool:
    # A character class plus a trailing extension in one regex backtracks
    # quadratically on long non-matching input; check the two parts separately.
    suffix = next((s for s in _IMAGE_SUFFIXES if path.lower().endswith(s)), None)
    return (
        suffix is not None
        and len(path) > len(suffix)
        and _SAFE_CHARS.fullmatch(path) is not None
    )


@router.get(
    "/images/{storage_path:path}",
    response_class=RedirectResponse,
    status_code=307,
    responses={
        **AUTHENTICATED,
        **BAD_REQUEST,
        **NOT_FOUND,
        429: {
            "model": RateLimitedBody,
            "description": "Too many image links for this account",
        },
    },
)
@limiter.limit(IMAGE_LINK_LIMIT, key_func=account_address, scope="weather-image-link")
async def weather_image(
    request: Request,
    storage_path: str,
    _current_user: ImageViewer,
    session: SessionDep,
) -> Response:
    """Issue a short-lived download redirect scoped to the environment's wxwatch prefix.

    Only PNG, JPEG, GIF and WebP names are accepted; anything else is a 400. At most
    600 a minute per account (429 after that).
    """
    _ = request
    # Sign-in was this request's only database work; a local file can take a
    # while to download, so its connection goes back to the pool first (#2599).
    await release_before_streaming(session)
    if not _is_safe_image_path(storage_path) or any(
        part in {"", ".", ".."} for part in storage_path.split("/")
    ):
        raise InvalidImagePathError()
    if wxwatch_settings.LOCAL_IMAGES_DIR is not None:
        root = wxwatch_settings.LOCAL_IMAGES_DIR.resolve()
        path = (root / storage_path).resolve()
        if not path.is_relative_to(root) or not path.is_file():
            raise NotFoundError("Archived image not found")
        return FileResponse(path, headers={"Cache-Control": "private, no-store"})
    try:
        url = service.storage_service.presigned_download_url(
            f"wxwatch/{storage_path}", expires_in=60
        )
    except service.StorageNotConfiguredError:
        raise ObjectStorageNotConfiguredError() from None
    return RedirectResponse(
        url, status_code=307, headers={"Cache-Control": "private, no-store"}
    )


@router.get(
    "/assets/{asset_id}",
    response_class=StreamingResponse,
    responses={
        200: {
            "description": "Verified image bytes",
            "content": {
                "image/png": {},
                "image/jpeg": {},
                "image/gif": {},
                "image/webp": {},
                "application/octet-stream": {},
            },
        },
        404: {"model": ApiError, "description": "Asset not found"},
        503: {"description": "No verified asset replica is available"},
    },
)
async def archive_asset(
    asset_id: UUID,
    _user: BrowserUser,
    image_session: ImageSession,
    session: SessionDep,
) -> Response:
    """Deliver verified bytes by stable asset ID; storage locations stay private."""
    asset = await assets.find(image_session, asset_id)
    # Both connections (sign-in and the archive) are back in their pools before
    # the file is checked and streamed (#2599).
    await release_before_streaming(session, image_session)
    return await assets.deliver(asset)
