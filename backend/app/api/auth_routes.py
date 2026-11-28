from __future__ import annotations

import logging
import re
from urllib.parse import urlencode

from fastapi import APIRouter, Query, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from app.api.deps import api_error
from app.core.config import get_settings
from app.services.auth_flows import (
    AuthFlowError,
    build_google_authorize_url,
    exchange_google_code,
    generate_supabase_link_token,
    safe_next_path,
    send_password_reset_email,
    send_signup_confirmation_email,
    verify_oauth_state,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE_RE = re.compile(r"^[0-9+\-\s()]{8,20}$")


class SignupRequest(BaseModel):
    full_name: str = Field(..., min_length=1, max_length=120)
    phone: str = Field(..., min_length=8, max_length=30)
    email: str = Field(..., min_length=3, max_length=254)
    password: str = Field(..., min_length=6, max_length=128)
    next: str = Field(default="/chat", max_length=250)


class SignupResponse(BaseModel):
    message: str


class ForgotPasswordRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=254)


class ForgotPasswordResponse(BaseModel):
    message: str


def _frontend_redirect(path: str, params: dict[str, str]) -> RedirectResponse:
    base = get_settings().frontend_url.rstrip("/")
    query = urlencode(params)
    url = f"{base}{path}?{query}" if query else f"{base}{path}"
    return RedirectResponse(url=url, status_code=302)


@router.get("/google/login", summary="Bắt đầu đăng nhập bằng Google OAuth 2.0")
async def google_login(next: str = Query(default="/chat")) -> RedirectResponse:
    settings = get_settings()
    if not settings.has_google_oauth or not settings.supabase_service_role_key.strip():
        return _frontend_redirect("/login", {"error": "google_not_configured"})
    authorize_url = build_google_authorize_url(settings, safe_next_path(next))
    return RedirectResponse(url=authorize_url, status_code=302)


@router.get("/google/callback", summary="Xử lý callback từ Google OAuth 2.0")
async def google_callback(
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
) -> RedirectResponse:
    settings = get_settings()
    if error or not code or not state:
        return _frontend_redirect("/login", {"error": "google_cancelled"})
    if not settings.has_google_oauth:
        return _frontend_redirect("/login", {"error": "google_not_configured"})

    try:
        next_path = verify_oauth_state(settings.google_client_secret.strip(), state)
        user_info = await run_in_threadpool(exchange_google_code, settings, code)
        metadata = {"provider": "google"}
        if user_info.name:
            metadata["full_name"] = user_info.name
        if user_info.picture:
            metadata["avatar_url"] = user_info.picture
        hashed_token = await run_in_threadpool(
            lambda: generate_supabase_link_token(
                settings,
                email=user_info.email,
                link_type="magiclink",
                user_metadata=metadata,
                create_if_missing=True,
            )
        )
        if not hashed_token:
            return _frontend_redirect("/login", {"error": "google_failed"})
    except AuthFlowError as exc:
        logger.warning("Đăng nhập Google thất bại (%s): %s", exc.code, exc)
        return _frontend_redirect("/login", {"error": exc.code})

    return _frontend_redirect(
        "/auth/callback",
        {
            "token_hash": hashed_token,
            "type": "magiclink",
            "next": next_path,
        },
    )


@router.post(
    "/signup",
    response_model=SignupResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Đăng ký tài khoản mới kèm Họ tên, SĐT và gửi thư xác nhận qua Gmail SMTP",
)
async def signup_account(payload: SignupRequest) -> SignupResponse:
    full_name = payload.full_name.strip()
    phone = payload.phone.strip()
    email = payload.email.strip().lower()

    if not full_name:
        raise api_error(422, "invalid_full_name", "Vui lòng nhập họ và tên của bạn.")
    if not _PHONE_RE.match(phone):
        raise api_error(422, "invalid_phone", "Số điện thoại không hợp lệ (cần từ 8–15 chữ số).")
    if not _EMAIL_RE.match(email):
        raise api_error(422, "invalid_email", "Địa chỉ email không hợp lệ.")
    if len(payload.password) < 6:
        raise api_error(422, "invalid_password", "Mật khẩu cần tối thiểu 6 ký tự.")

    settings = get_settings()
    if not settings.has_smtp_config or not settings.supabase_service_role_key.strip():
        raise api_error(
            503,
            "signup_unavailable",
            "Dịch vụ gửi email xác nhận đăng ký chưa được cấu hình.",
        )

    next_path = safe_next_path(payload.next)
    try:
        hashed_token = await run_in_threadpool(
            lambda: generate_supabase_link_token(
                settings,
                email=email,
                link_type="signup",
                password=payload.password,
                user_metadata={
                    "full_name": full_name,
                    "phone": phone,
                    "provider": "email",
                },
                create_if_missing=False,
            )
        )
        if not hashed_token:
            raise api_error(502, "signup_token_failed", "Không tạo được mã kích hoạt tài khoản.")

        base = settings.frontend_url.rstrip("/")
        confirm_query = urlencode(
            {
                "token_hash": hashed_token,
                "type": "signup",
                "next": next_path,
            }
        )
        confirm_url = f"{base}/auth/callback?{confirm_query}"
        await run_in_threadpool(
            lambda: send_signup_confirmation_email(
                settings,
                to_email=email,
                full_name=full_name,
                phone=phone,
                confirm_url=confirm_url,
            )
        )
    except AuthFlowError as exc:
        raise api_error(exc.status_code, exc.code, str(exc)) from exc

    return SignupResponse(
        message=(
            f"Tài khoản đã được khởi tạo! Chúng tôi đã gửi thư xác nhận tới {email}. "
            "Bạn hãy mở hộp thư Gmail và bấm nút “Xác nhận & Kích hoạt tài khoản” để hoàn tất."
        )
    )


@router.post(
    "/forgot-password",
    response_model=ForgotPasswordResponse,
    summary="Gửi email đặt lại mật khẩu qua Gmail SMTP",
)
async def forgot_password(payload: ForgotPasswordRequest) -> ForgotPasswordResponse:
    email = payload.email.strip().lower()
    if not _EMAIL_RE.match(email):
        raise api_error(422, "invalid_email", "Địa chỉ email không hợp lệ.")

    settings = get_settings()
    if not settings.has_smtp_config or not settings.supabase_service_role_key.strip():
        raise api_error(
            503,
            "password_reset_unavailable",
            "Dịch vụ đặt lại mật khẩu chưa được cấu hình.",
        )

    try:
        hashed_token = await run_in_threadpool(
            lambda: generate_supabase_link_token(
                settings,
                email=email,
                link_type="recovery",
                create_if_missing=False,
            )
        )
        if hashed_token:
            base = settings.frontend_url.rstrip("/")
            reset_query = urlencode(
                {
                    "token_hash": hashed_token,
                    "type": "recovery",
                    "next": "/auth/reset-password",
                }
            )
            reset_url = f"{base}/auth/callback?{reset_query}"
            await run_in_threadpool(
                lambda: send_password_reset_email(settings, to_email=email, reset_url=reset_url)
            )
    except AuthFlowError as exc:
        raise api_error(exc.status_code, exc.code, str(exc)) from exc

    return ForgotPasswordResponse(
        message=(
            "Nếu email tồn tại trong hệ thống, liên kết đặt lại mật khẩu đã được gửi tới "
            "hộp thư của bạn. Hãy kiểm tra cả mục Thư rác (Spam) nhé."
        )
    )
