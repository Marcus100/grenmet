"""One-off setup steps that already ran, so seeds never repeat them (#2873).

A seed that must act only once (grant a late permission to a default role, load
GAA's pay items, create the production baseline) checks for its marker here and
adds it in the same transaction as the work. Removing a marker makes that step
run again on the next seed.

Kernel file: it imports no module, so platform and product seeds can both use it.
The table keeps its first name, ``baseline_step``.
"""

from datetime import datetime

from sqlalchemy import String
from sqlalchemy.orm import Mapped, mapped_column

from src.orm import Base
from src.utils.datetime import utc_now


class SetupStep(Base):
    __tablename__ = "baseline_step"

    key: Mapped[str] = mapped_column(String(150), primary_key=True)
    completed_at: Mapped[datetime] = mapped_column(default=utc_now)
