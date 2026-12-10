from datetime import date
from typing import Annotated
from uuid import UUID

from pydantic import Field

from src.models import BaseModel, UtcDateTime


class CleanerArea(BaseModel):
    id: int
    code: str
    name: str
    buildingId: int


class CleanerShift(BaseModel):
    id: UUID
    workDate: date
    shiftName: str
    # HH:MM; a shift ending before it starts runs past midnight.
    startsAt: str
    endsAt: str
    zoneId: int
    zoneName: str
    note: str | None
    areas: list[CleanerArea]


class VisitStart(BaseModel):
    # The signed value printed on the area's QR label. Time is never accepted
    # from the client: the server clock is the record.
    qrToken: Annotated[str, Field(max_length=100)]


class CleanerVisit(BaseModel):
    id: UUID
    areaId: int
    areaCode: str
    areaName: str
    shiftAssignmentId: UUID
    startedAt: UtcDateTime
    completedAt: UtcDateTime | None


class AreaQr(BaseModel):
    areaId: int
    areaCode: str
    # Signed value for the label; the path is what the QR code opens.
    token: str
    path: str
