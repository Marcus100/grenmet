"""Storage: index every column that stores an upload id (#2014).

Additive: seven indexes, built concurrently, nothing else.

``GET /storage/public/{id}`` now checks whether any reference column points at a
``booking-*`` upload (``sweep.unreferenced()``) before serving it, and the hourly
sweep runs the same check. Each check is an ``EXISTS`` lookup by upload id. None of
these columns had an index led by it (the attachment and gallery tables only had
composite unique constraints with ``file_id`` second), so each lookup was a scan.

Each index is built with ``CREATE INDEX CONCURRENTLY``, because bookings, events,
incidents and the ops log are written all day.

If a concurrent build fails, Postgres leaves an INVALID index under that name, and a
re-run skips it (``if_not_exists``). Queries still work, because an invalid index is
ignored, but the lookup falls back to a scan. After a failed deploy, check
``pg_index.indisvalid`` for these names, then drop and re-run.

The downgrade drops the seven indexes and nothing else.

Revision ID: uploadrefindexes20261129
Revises: contactformeruser20261129
"""

from alembic import op

revision = "uploadrefindexes20261129"
down_revision = "contactformeruser20261129"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.get_context().autocommit_block():
        op.create_index(
            "bookings_profile_logo_file_id_idx",
            "profile",
            ["logo_file_id"],
            schema="bookings",
            postgresql_concurrently=True,
            if_not_exists=True,
        )
        op.create_index(
            "bookings_profile_cover_file_id_idx",
            "profile",
            ["cover_file_id"],
            schema="bookings",
            postgresql_concurrently=True,
            if_not_exists=True,
        )
        op.create_index(
            "bookings_gallery_photo_file_id_idx",
            "gallery_photo",
            ["file_id"],
            schema="bookings",
            postgresql_concurrently=True,
            if_not_exists=True,
        )
        op.create_index(
            "events_organisers_logo_file_id_idx",
            "organisers",
            ["logo_file_id"],
            schema="events",
            postgresql_concurrently=True,
            if_not_exists=True,
        )
        op.create_index(
            "events_listings_image_file_id_idx",
            "listings",
            ["image_file_id"],
            schema="events",
            postgresql_concurrently=True,
            if_not_exists=True,
        )
        op.create_index(
            "incidents_attachment_file_id_idx",
            "attachment",
            ["file_id"],
            schema="incidents",
            postgresql_concurrently=True,
            if_not_exists=True,
        )
        op.create_index(
            "opslog_entry_attachment_file_id_idx",
            "entry_attachment",
            ["file_id"],
            schema="opslog",
            postgresql_concurrently=True,
            if_not_exists=True,
        )


def downgrade() -> None:
    with op.get_context().autocommit_block():
        op.drop_index(
            "opslog_entry_attachment_file_id_idx",
            table_name="entry_attachment",
            schema="opslog",
            postgresql_concurrently=True,
            if_exists=True,
        )
        op.drop_index(
            "incidents_attachment_file_id_idx",
            table_name="attachment",
            schema="incidents",
            postgresql_concurrently=True,
            if_exists=True,
        )
        op.drop_index(
            "events_listings_image_file_id_idx",
            table_name="listings",
            schema="events",
            postgresql_concurrently=True,
            if_exists=True,
        )
        op.drop_index(
            "events_organisers_logo_file_id_idx",
            table_name="organisers",
            schema="events",
            postgresql_concurrently=True,
            if_exists=True,
        )
        op.drop_index(
            "bookings_gallery_photo_file_id_idx",
            table_name="gallery_photo",
            schema="bookings",
            postgresql_concurrently=True,
            if_exists=True,
        )
        op.drop_index(
            "bookings_profile_cover_file_id_idx",
            table_name="profile",
            schema="bookings",
            postgresql_concurrently=True,
            if_exists=True,
        )
        op.drop_index(
            "bookings_profile_logo_file_id_idx",
            table_name="profile",
            schema="bookings",
            postgresql_concurrently=True,
            if_exists=True,
        )
