from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import secrets
import smtplib
import time
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formataddr
from typing import Any, Literal
from urllib.parse import urlencode

import httpx

from app.core.auth import supabase_api_base
from app.core.config import Settings

logger = logging.getLogger(__name__)

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"


class AuthFlowError(Exception):
    """Lỗi trong luồng OAuth hoặc đặt lại mật khẩu."""

    def __init__(self, message: str, *, code: str = "auth_flow_error", status_code: int = 400):
        super().__init__(message)
        self.code = code
        self.status_code = status_code


@dataclass(frozen=True)
class GoogleUserInfo:
    email: str
    email_verified: bool
    name: str | None = None
    picture: str | None = None


def safe_next_path(raw: str | None) -> str:
    if not raw or not raw.startswith("/") or raw.startswith("//"):
        return "/chat"
    return raw


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text: str) -> bytes:
    padding = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(f"{text}{padding}".encode("ascii"))


def sign_oauth_state(secret: str, next_path: str, *, ttl_seconds: int = 600) -> str:
    payload = {
        "next": safe_next_path(next_path),
        "exp": int(time.time()) + ttl_seconds,
        "nonce": secrets.token_urlsafe(12),
    }
    encoded = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signature = _b64url_encode(
        hmac.new(secret.encode("utf-8"), encoded.encode("ascii"), hashlib.sha256).digest()
    )
    return f"{encoded}.{signature}"


def verify_oauth_state(secret: str, state: str) -> str:
    if not state or "." not in state:
        raise AuthFlowError("Tham số state không hợp lệ.", code="invalid_state")
    encoded, signature = state.split(".", 1)
    expected = _b64url_encode(
        hmac.new(secret.encode("utf-8"), encoded.encode("ascii"), hashlib.sha256).digest()
    )
    if not hmac.compare_digest(signature, expected):
        raise AuthFlowError("Chữ ký state không khớp.", code="invalid_state")
    try:
        payload = json.loads(_b64url_decode(encoded).decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as exc:
        raise AuthFlowError("Không giải mã được tham số state.", code="invalid_state") from exc
    exp = payload.get("exp")
    if not isinstance(exp, int) or exp < int(time.time()):
        raise AuthFlowError("Phiên đăng nhập Google đã hết hạn.", code="expired_state")
    return safe_next_path(payload.get("next"))


def build_google_authorize_url(settings: Settings, next_path: str) -> str:
    if not settings.has_google_oauth:
        raise AuthFlowError(
            "Chưa cấu hình Google OAuth.", code="google_not_configured", status_code=503
        )
    state = sign_oauth_state(settings.google_client_secret.strip(), next_path)
    params = {
        "client_id": settings.google_client_id.strip(),
        "redirect_uri": settings.google_redirect_uri.strip(),
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "prompt": "select_account",
        "access_type": "online",
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


def exchange_google_code(
    settings: Settings,
    code: str,
    *,
    client: httpx.Client | None = None,
) -> GoogleUserInfo:
    if not settings.has_google_oauth:
        raise AuthFlowError(
            "Chưa cấu hình Google OAuth.", code="google_not_configured", status_code=503
        )
    own_client = client is None
    http = client or httpx.Client(timeout=12.0)
    try:
        token_resp = http.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": settings.google_client_id.strip(),
                "client_secret": settings.google_client_secret.strip(),
                "redirect_uri": settings.google_redirect_uri.strip(),
                "grant_type": "authorization_code",
            },
            headers={"Accept": "application/json"},
        )
        if token_resp.status_code != 200:
            logger.warning("Đổi mã Google OAuth thất bại: HTTP %s", token_resp.status_code)
            raise AuthFlowError(
                "Không xác thực được mã đăng nhập Google.",
                code="google_token_error",
                status_code=502,
            )
        access_token = (token_resp.json() or {}).get("access_token")
        if not isinstance(access_token, str) or not access_token:
            raise AuthFlowError(
                "Google không trả về access token.", code="google_token_error", status_code=502
            )

        info_resp = http.get(
            GOOGLE_USERINFO_URL,
            headers={"Authorization": f"Bearer {access_token}", "Accept": "application/json"},
        )
        if info_resp.status_code != 200:
            logger.warning(
                "Lấy thông tin tài khoản Google thất bại: HTTP %s", info_resp.status_code
            )
            raise AuthFlowError(
                "Không lấy được thông tin tài khoản Google.",
                code="google_userinfo_error",
                status_code=502,
            )
        info = info_resp.json() or {}
        email = str(info.get("email") or "").strip().lower()
        email_verified = bool(info.get("email_verified"))
        if not email or not email_verified:
            raise AuthFlowError(
                "Tài khoản Google chưa xác minh địa chỉ email.",
                code="google_email_unverified",
                status_code=403,
            )
        return GoogleUserInfo(
            email=email,
            email_verified=email_verified,
            name=str(info.get("name")).strip() if info.get("name") else None,
            picture=str(info.get("picture")).strip() if info.get("picture") else None,
        )
    except httpx.HTTPError as exc:
        logger.warning("Lỗi mạng khi gọi Google OAuth: %s", exc.__class__.__name__)
        raise AuthFlowError(
            "Không kết nối được tới máy chủ Google.", code="google_network_error", status_code=502
        ) from exc
    finally:
        if own_client:
            http.close()


def _extract_hashed_token(body: dict[str, Any]) -> str | None:
    direct = body.get("hashed_token")
    if isinstance(direct, str) and direct:
        return direct
    props = body.get("properties")
    if isinstance(props, dict):
        nested = props.get("hashed_token")
        if isinstance(nested, str) and nested:
            return nested
    return None


def generate_supabase_link_token(
    settings: Settings,
    *,
    email: str,
    link_type: Literal["magiclink", "recovery"],
    user_metadata: dict[str, Any] | None = None,
    create_if_missing: bool = False,
    client: httpx.Client | None = None,
) -> str | None:
    base_url = supabase_api_base(settings.supabase_url)
    service_key = settings.supabase_service_role_key.strip()
    if not base_url or not service_key:
        raise AuthFlowError(
            "Chưa cấu hình SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY.",
            code="supabase_not_configured",
            status_code=503,
        )
    headers = {
        "apikey": service_key,
        "Authorization": f"Bearer {service_key}",
        "Content-Type": "application/json",
    }
    own_client = client is None
    http = client or httpx.Client(timeout=12.0)
    try:
        if create_if_missing:
            create_payload: dict[str, Any] = {
                "email": email,
                "email_confirm": True,
            }
            if user_metadata:
                create_payload["user_metadata"] = user_metadata
            create_resp = http.post(
                f"{base_url}/auth/v1/admin/users",
                headers=headers,
                json=create_payload,
            )
            if create_resp.status_code not in (200, 201, 422):
                logger.warning(
                    "Tạo người dùng Supabase cho OAuth trả về HTTP %s", create_resp.status_code
                )

        link_resp = http.post(
            f"{base_url}/auth/v1/admin/generate_link",
            headers=headers,
            json={"type": link_type, "email": email},
        )
        if link_resp.status_code in (404, 422) and link_type == "recovery":
            return None
        if link_resp.status_code != 200:
            logger.warning(
                "Supabase generate_link (%s) thất bại: HTTP %s", link_type, link_resp.status_code
            )
            raise AuthFlowError(
                "Không tạo được liên kết xác thực từ Supabase.",
                code="supabase_link_error",
                status_code=502,
            )
        token = _extract_hashed_token(link_resp.json() or {})
        if not token:
            raise AuthFlowError(
                "Supabase không trả về mã xác thực.",
                code="supabase_link_error",
                status_code=502,
            )
        return token
    except httpx.HTTPError as exc:
        logger.warning("Lỗi mạng khi gọi Supabase Admin API: %s", exc.__class__.__name__)
        raise AuthFlowError(
            "Không kết nối được dịch vụ xác thực Supabase.",
            code="supabase_network_error",
            status_code=502,
        ) from exc
    finally:
        if own_client:
            http.close()


def send_password_reset_email(settings: Settings, *, to_email: str, reset_url: str) -> None:
    if not settings.has_smtp_config:
        raise AuthFlowError(
            "Chưa cấu hình máy chủ gửi email SMTP.", code="smtp_not_configured", status_code=503
        )
    smtp_user = settings.smtp_user.strip()
    smtp_password = settings.smtp_password.replace(" ", "").strip()
    from_email = settings.smtp_from_email.strip() or smtp_user
    from_name = settings.smtp_from_name.strip() or "AWS SAA-C03 RAG"

    msg = EmailMessage()
    msg["Subject"] = "Đặt lại mật khẩu - Chatbot RAG luyện thi AWS SAA-C03"
    msg["From"] = formataddr((from_name, from_email))
    msg["To"] = to_email

    plain_body = (
        "Xin chào,\n\n"
        "Bạn vừa yêu cầu đặt lại mật khẩu cho tài khoản Chatbot RAG luyện thi AWS SAA-C03.\n"
        "Hãy mở liên kết dưới đây để tạo mật khẩu mới:\n\n"
        f"{reset_url}\n\n"
        "Liên kết chỉ có hiệu lực một lần. Nếu bạn không yêu cầu thao tác này, "
        "hãy bỏ qua email này.\n"
    )
    card_style = (
        "max-width: 520px; margin: 0 auto; padding: 24px; "
        "border: 1px solid #e2e8f0; border-radius: 12px;"
    )
    btn_style = (
        "display: inline-block; background: #1d4ed8; color: #ffffff; "
        "text-decoration: none; padding: 12px 20px; border-radius: 8px; font-weight: 600;"
    )
    html_body = f"""<!DOCTYPE html>
<html lang="vi">
  <body style="font-family: Arial, sans-serif; color: #1e293b; line-height: 1.6;">
    <div style="{card_style}">
      <h2 style="margin-top: 0; color: #0f172a;">Đặt lại mật khẩu</h2>
      <p>Xin chào,</p>
      <p>
        Bạn vừa yêu cầu đặt lại mật khẩu cho tài khoản
        <strong>Chatbot RAG luyện thi AWS SAA-C03</strong>.
      </p>
      <p style="margin: 24px 0;">
        <a href="{reset_url}" style="{btn_style}">Đặt mật khẩu mới</a>
      </p>
      <p style="font-size: 13px; color: #64748b;">
        Nếu nút không hoạt động, hãy sao chép và dán liên kết sau vào trình duyệt:<br />
        <a href="{reset_url}" style="color: #1d4ed8; word-break: break-all;">{reset_url}</a>
      </p>
      <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
      <p style="font-size: 12px; color: #64748b; margin-bottom: 0;">
        Nếu bạn không yêu cầu đặt lại mật khẩu, vui lòng bỏ qua email này.
      </p>
    </div>
  </body>
</html>"""

    msg.set_content(plain_body)
    msg.add_alternative(html_body, subtype="html")

    try:
        with smtplib.SMTP(settings.smtp_host.strip(), settings.smtp_port, timeout=15) as server:
            server.ehlo()
            server.starttls()
            server.ehlo()
            server.login(smtp_user, smtp_password)
            server.send_message(msg)
    except smtplib.SMTPException as exc:
        logger.warning("Gửi email đặt lại mật khẩu thất bại: %s", exc.__class__.__name__)
        raise AuthFlowError(
            "Không gửi được email đặt lại mật khẩu. Vui lòng thử lại sau.",
            code="smtp_send_failed",
            status_code=502,
        ) from exc
    except OSError as exc:
        logger.warning("Lỗi kết nối SMTP: %s", exc.__class__.__name__)
        raise AuthFlowError(
            "Không kết nối được máy chủ email. Vui lòng thử lại sau.",
            code="smtp_connection_failed",
            status_code=502,
        ) from exc
