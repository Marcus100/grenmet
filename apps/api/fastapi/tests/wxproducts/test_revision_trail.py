"""Every wxproducts write route leaves one actor-stamped revision row (#2906)."""

import httpx
from sqlalchemy import text

from src.auth.browser import get_browser_or_token_user
from src.main import app
from src.wxproducts.dependencies import ProductAuthor, get_author
from tests.wxproducts.test_authoring import actor as actor
from tests.wxproducts.test_authoring import current_input
from tests.wxproducts.test_authoring import weather_sessions as weather_sessions
from tests.wxproducts.test_aviation import payload


async def test_write_routes_stamp_the_actor_on_the_revision_trail(
    weather_sessions, actor
):
    app.dependency_overrides[get_browser_or_token_user] = lambda: actor
    product = current_input(action="draft")
    draft = payload()
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            saved = await client.post(
                "/api/v1/wxproducts/products", json=product.model_dump(mode="json")
            )
            assert saved.status_code == 200, saved.text
            app.dependency_overrides[get_author] = lambda: ProductAuthor(
                user=actor, allowed_kinds=["aviation"]
            )
            saved = await client.post(
                "/api/v1/wxproducts/aviation/drafts",
                json=draft.model_dump(mode="json"),
            )
            assert saved.status_code == 200, saved.text
    finally:
        app.dependency_overrides.pop(get_browser_or_token_user, None)
        app.dependency_overrides.pop(get_author, None)
    async with weather_sessions() as session:
        for table in ("authored_product_revisions", "aviation_draft_revisions"):
            rows = (
                await session.execute(text(f"SELECT actor_id FROM {table}"))
            ).all()
            assert [row.actor_id for row in rows] == [str(actor.id)], table
