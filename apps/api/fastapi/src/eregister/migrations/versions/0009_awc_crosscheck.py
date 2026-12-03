"""Aviation Weather Center METAR cross-check (#2424).

Additive on the eRegister chain. ``awc_crosscheck`` holds one advisory comparison per
station and UTC hour: the observer's METAR against the AWC report, with the elements
that differ. ``awc_fetch_failure`` records a fetch that did not produce a payload
(timeout, rate limit, HTTP error, malformed body); it is never alerted.

Nothing here changes a register observation or gates a send.

The downgrade drops both tables; no other table refers to them.
"""

from alembic import op

revision = "eregister_0009"
down_revision = "eregister_0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE awc_crosscheck (
          id uuid PRIMARY KEY,
          station_icao text NOT NULL,
          hour_at timestamptz NOT NULL,
          outcome text NOT NULL,
          source text NOT NULL,
          source_issued_at timestamptz,
          fetched_at timestamptz NOT NULL,
          awc_raw text,
          gms_observation_id uuid REFERENCES register_observations(id),
          gms_kind text,
          gms_raw text,
          differences jsonb NOT NULL DEFAULT '{}'::jsonb,
          CONSTRAINT awc_crosscheck_outcome CHECK (
            outcome IN ('match', 'mismatch', 'missing_gms', 'missing_awc')
          ),
          CONSTRAINT awc_crosscheck_station_hour_key UNIQUE (station_icao, hour_at)
        )
        """
    )
    op.execute(  # migration-safety: the table is created in this revision, no rows yet
        "CREATE INDEX awc_crosscheck_hour_idx ON awc_crosscheck (hour_at DESC)"
    )
    op.execute(
        """
        CREATE TABLE awc_fetch_failure (
          id uuid PRIMARY KEY,
          station_icao text NOT NULL,
          failed_at timestamptz NOT NULL,
          outcome text NOT NULL,
          detail text,
          CONSTRAINT awc_fetch_failure_outcome CHECK (
            outcome IN ('timeout', 'rate_limited', 'http_error', 'malformed', 'internal_error')
          )
        )
        """
    )
    op.execute(  # migration-safety: the table is created in this revision and holds no rows yet
        "CREATE INDEX awc_fetch_failure_time_idx ON awc_fetch_failure (failed_at DESC)"
    )


def downgrade() -> None:
    op.execute("DROP TABLE awc_fetch_failure")
    op.execute("DROP TABLE awc_crosscheck")
