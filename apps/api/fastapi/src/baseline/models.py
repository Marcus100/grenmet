from sqlalchemy import JSON, String
from sqlalchemy.orm import Mapped, mapped_column

from src.orm import Base


class ApprovalPolicy(Base):
    __tablename__ = "approval_policy"

    key: Mapped[str] = mapped_column(String(150), primary_key=True)
    allow_self_approval: Mapped[bool] = mapped_column(default=False)
    require_distinct_approvers: Mapped[bool] = mapped_column(default=True)


class ProductAccessPolicy(Base):
    __tablename__ = "product_access_policy"

    kind: Mapped[str] = mapped_column(String(50), primary_key=True)
    grade_ids: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
