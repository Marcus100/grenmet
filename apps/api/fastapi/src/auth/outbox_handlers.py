"""Outbox handler: end a replayed session chain that lock conflicts kept from finishing.

``end_reused_session_chain_with_retry`` queues ``auth.session_chain_end`` when its
inline attempts conflict (#2193). The worker then ends the chain of the replayed
session. The handler is idempotent: an ended chain is left alone and writes nothing,
so at-least-once delivery is safe. The payload holds only a session id.
"""

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from src import outbox
from src.auth import sessions
from src.auth.models import Session as LoginSession


@outbox.handler(sessions.REPLAY_CHAIN_END_TOPIC)
async def end_session_chain(
    session: AsyncSession, message: outbox.OutboxMessage
) -> None:
    replayed = await session.get(
        LoginSession, uuid.UUID(message.payload["replayed_session_id"])
    )
    if replayed is None:
        return
    await sessions.finish_reused_session_chain(session=session, db_session=replayed)
