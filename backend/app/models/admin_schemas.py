from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field


class AdminTotals(BaseModel):
    questions: int
    documents: int
    chunks: int
    sessions: int
    queries: int
    cost_usd: float
    refusal_rate: float
    error_rate: float
    latency_p50_ms: float | None
    latency_p95_ms: float | None
    ttft_p95_ms: float | None


class AdminDailyPoint(BaseModel):
    day: datetime
    queries: int
    cost_usd: float
    refusals: int
    latency_p95_ms: float | None


class AdminStatsResponse(BaseModel):
    period_days: int
    totals: AdminTotals
    daily: list[AdminDailyPoint]
    generated_at: datetime


class AdminUserItem(BaseModel):
    id: UUID
    email: str
    full_name: str | None = None
    phone: str | None = None
    study_goal: str | None = None
    provider: str = "email"
    is_admin: bool = False
    email_confirmed: bool = False
    is_banned: bool = False
    created_at: datetime | None = None
    last_sign_in_at: datetime | None = None
    session_count: int = 0
    attempt_count: int = 0


class AdminUserListResponse(BaseModel):
    items: list[AdminUserItem]
    total: int


class AdminUserCreateRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=254)
    password: str = Field(..., min_length=6, max_length=128)
    full_name: str | None = Field(default=None, max_length=120)
    phone: str | None = Field(default=None, max_length=30)
    is_admin: bool = False


class AdminUserUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, max_length=120)
    phone: str | None = Field(default=None, max_length=30)
    study_goal: str | None = Field(default=None, max_length=200)
    password: str | None = Field(default=None, max_length=128)
    is_admin: bool | None = None
    is_banned: bool | None = None
    email_confirm: bool | None = None
