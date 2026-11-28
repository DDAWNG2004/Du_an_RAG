from __future__ import annotations

import base64
import hashlib
import hmac
import html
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
    """Lỗi trong luồng OAuth, đăng ký hoặc đặt lại mật khẩu."""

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
    link_type: Literal["magiclink", "recovery", "signup"],
    password: str | None = None,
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
        if create_if_missing and link_type != "signup":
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

        link_payload: dict[str, Any] = {"type": link_type, "email": email}
        if link_type == "signup":
            if password:
                link_payload["password"] = password
            if user_metadata:
                link_payload["data"] = user_metadata

        link_resp = http.post(
            f"{base_url}/auth/v1/admin/generate_link",
            headers=headers,
            json=link_payload,
        )
        if link_resp.status_code in (404, 422) and link_type == "recovery":
            return None
        if link_resp.status_code in (409, 422) and link_type == "signup":
            raise AuthFlowError(
                "Email này đã được đăng ký tài khoản. Hãy chuyển sang tab Đăng nhập "
                "hoặc dùng Quên mật khẩu.",
                code="user_already_registered",
                status_code=409,
            )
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


def _send_smtp_message(settings: Settings, msg: EmailMessage) -> None:
    if not settings.has_smtp_config:
        raise AuthFlowError(
            "Chưa cấu hình máy chủ gửi email SMTP.", code="smtp_not_configured", status_code=503
        )
    smtp_user = settings.smtp_user.strip()
    smtp_password = settings.smtp_password.replace(" ", "").strip()
    try:
        with smtplib.SMTP(settings.smtp_host.strip(), settings.smtp_port, timeout=15) as server:
            server.ehlo()
            server.starttls()
            server.ehlo()
            server.login(smtp_user, smtp_password)
            server.send_message(msg)
    except smtplib.SMTPException as exc:
        logger.warning("Gửi email qua SMTP thất bại: %s", exc.__class__.__name__)
        raise AuthFlowError(
            "Không gửi được email xác thực. Vui lòng thử lại sau.",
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


def _render_email_layout(
    *,
    badge_text: str,
    heading: str,
    greeting_name: str | None,
    intro_html: str,
    info_rows: list[tuple[str, str]] | None,
    cta_label: str,
    cta_url: str,
    security_note: str,
) -> str:
    safe_url = html.escape(cta_url, quote=True)
    greeting = (
        f"Xin chào <strong style='color:#0e2336;'>{html.escape(greeting_name)}</strong>,"
        if greeting_name
        else "Xin chào bạn,"
    )
    info_table_html = ""
    if info_rows:
        td_lbl = (
            "padding:8px 12px; color:#5d6b78; font-size:13px; "
            "border-bottom:1px solid #e2e8f0; width:38%;"
        )
        td_val = (
            "padding:8px 12px; color:#0e2336; font-size:13px; "
            "font-weight:600; border-bottom:1px solid #e2e8f0;"
        )
        box_style = (
            "margin:20px 0; border:1px solid #cbd5e1; border-radius:10px; "
            "overflow:hidden; background:#f8fbff;"
        )
        box_head = (
            "background:#eef4fa; padding:8px 12px; font-size:12px; font-weight:700; "
            "color:#1f4e79; text-transform:uppercase; letter-spacing:0.5px;"
        )
        rows_html = "".join(
            f"""
            <tr>
              <td style="{td_lbl}">{html.escape(label)}</td>
              <td style="{td_val}">{html.escape(value)}</td>
            </tr>"""
            for label, value in info_rows
        )
        info_table_html = f"""
        <div style="{box_style}">
          <div style="{box_head}">Thông tin tài khoản của bạn</div>
          <table style="width:100%; border-collapse:collapse;">
            <tbody>{rows_html}</tbody>
          </table>
        </div>"""

    body_style = (
        "margin:0; padding:24px 12px; background:#f2f5f9; "
        "font-family:'Segoe UI',Arial,sans-serif; color:#17242f; line-height:1.6;"
    )
    wrap_style = (
        "max-width:580px; margin:0 auto; background:#ffffff; "
        "border:1px solid #dbe5f0; border-radius:14px; overflow:hidden; "
        "box-shadow:0 4px 14px rgba(14,35,54,0.06);"
    )
    header_style = (
        "background:linear-gradient(135deg,#0e2336 0%,#1f4e79 100%); "
        "padding:24px 28px; color:#ffffff;"
    )
    badge_style = (
        "display:inline-block; background:rgba(255,255,255,0.16); color:#eef4fa; "
        "font-size:11px; font-weight:700; padding:4px 12px; border-radius:999px; "
        "letter-spacing:0.6px; text-transform:uppercase; margin-bottom:10px;"
    )
    btn_style = (
        "display:inline-block; background:#1f4e79; color:#ffffff !important; "
        "text-decoration:none; padding:13px 26px; border-radius:9px; "
        "font-size:14px; font-weight:700; letter-spacing:0.2px;"
    )
    fallback_style = (
        "background:#f8fafc; border:1px dashed #cbd5e1; border-radius:8px; "
        "padding:12px 14px; font-size:12.5px; color:#5d6b78;"
    )
    footer_style = (
        "background:#f4f8fc; border-top:1px solid #e2e8f0; padding:14px 28px; "
        "text-align:center; font-size:11.5px; color:#64748b;"
    )
    return f"""<!DOCTYPE html>
<html lang="vi">
  <body style="{body_style}">
    <div style="{wrap_style}">
      <div style="{header_style}">
        <div style="{badge_style}">{html.escape(badge_text)}</div>
        <h1 style="margin:0; font-size:20px; font-weight:700; line-height:1.35; color:#ffffff;">
          {html.escape(heading)}
        </h1>
        <p style="margin:4px 0 0 0; font-size:12.5px; color:#cfe0f3;">
          Hệ thống Chatbot RAG hỗ trợ tự học &amp; luyện thi chứng chỉ AWS SAA-C03
        </p>
      </div>

      <div style="padding:26px 28px;">
        <p style="margin-top:0; font-size:14.5px;">{greeting}</p>
        <div style="font-size:14px; color:#2c3e50;">{intro_html}</div>
        {info_table_html}
        <div style="text-align:center; margin:26px 0;">
          <a href="{safe_url}" style="{btn_style}">{html.escape(cta_label)}</a>
        </div>
        <div style="{fallback_style}">
          Nếu nút bấm trên không mở được, hãy sao chép đường dẫn sau vào trình duyệt:<br />
          <a href="{safe_url}" style="color:#1f4e79; word-break:break-all;">{safe_url}</a>
        </div>
        <p style="margin:18px 0 0 0; font-size:12.5px; color:#64748b;">
          {html.escape(security_note)}
        </p>
      </div>

      <div style="{footer_style}">
        <strong>Chatbot RAG Luyện Thi AWS Certified Solutions Architect – Associate</strong><br />
        Email này được gửi tự động từ hệ thống xác thực tài khoản học tập.
      </div>
    </div>
  </body>
</html>"""


def send_signup_confirmation_email(
    settings: Settings,
    *,
    to_email: str,
    full_name: str,
    phone: str,
    confirm_url: str,
) -> None:
    smtp_user = settings.smtp_user.strip()
    from_email = settings.smtp_from_email.strip() or smtp_user
    from_name = settings.smtp_from_name.strip() or "AWS SAA-C03 RAG"

    msg = EmailMessage()
    msg["Subject"] = "Xác nhận kích hoạt tài khoản - Chatbot RAG luyện thi AWS SAA-C03"
    msg["From"] = formataddr((from_name, from_email))
    msg["To"] = to_email

    plain_body = (
        f"Xin chào {full_name},\n\n"
        "Cảm ơn bạn đã đăng ký tài khoản học tập tại hệ thống Chatbot RAG luyện thi AWS SAA-C03.\n"
        f"- Họ và tên: {full_name}\n"
        f"- Email đăng nhập: {to_email}\n"
        f"- Số điện thoại: {phone}\n\n"
        "Vui lòng mở liên kết dưới đây để xác nhận email và kích hoạt tài khoản của bạn:\n\n"
        f"{confirm_url}\n\n"
        "Nếu bạn không thực hiện đăng ký này, vui lòng bỏ qua email.\n"
    )
    html_body = _render_email_layout(
        badge_text="Xác thực đăng ký tài khoản",
        heading="Chào mừng bạn đến với hệ thống luyện thi AWS SAA-C03",
        greeting_name=full_name,
        intro_html=(
            "<p style='margin:0;'>Cảm ơn bạn đã đăng ký tài khoản học tập tại "
            "<strong>Chatbot RAG luyện thi AWS SAA-C03</strong>. "
            "Chỉ còn một bước cuối cùng: hãy bấm vào nút bên dưới để xác nhận địa chỉ email "
            "và kích hoạt tài khoản của bạn.</p>"
        ),
        info_rows=[
            ("Họ và tên", full_name),
            ("Email đăng nhập", to_email),
            ("Số điện thoại", phone),
            ("Vai trò tài khoản", "Học viên AWS SAA-C03"),
        ],
        cta_label="Xác nhận & Kích hoạt tài khoản",
        cta_url=confirm_url,
        security_note=(
            "Lưu ý bảo mật: Liên kết xác nhận này chỉ sử dụng một lần. "
            "Nếu bạn không đăng ký tài khoản này, vui lòng bỏ qua email."
        ),
    )

    msg.set_content(plain_body)
    msg.add_alternative(html_body, subtype="html")
    _send_smtp_message(settings, msg)


def send_password_reset_email(settings: Settings, *, to_email: str, reset_url: str) -> None:
    smtp_user = settings.smtp_user.strip()
    from_email = settings.smtp_from_email.strip() or smtp_user
    from_name = settings.smtp_from_name.strip() or "AWS SAA-C03 RAG"

    msg = EmailMessage()
    msg["Subject"] = "Yêu cầu đặt lại mật khẩu - Chatbot RAG luyện thi AWS SAA-C03"
    msg["From"] = formataddr((from_name, from_email))
    msg["To"] = to_email

    plain_body = (
        "Xin chào,\n\n"
        "Hệ thống vừa nhận được yêu cầu đặt lại mật khẩu cho tài khoản "
        f"({to_email}) trên Chatbot RAG luyện thi AWS SAA-C03.\n"
        "Hãy mở liên kết dưới đây để thiết lập mật khẩu mới:\n\n"
        f"{reset_url}\n\n"
        "Liên kết chỉ có hiệu lực một lần. Nếu bạn không yêu cầu thao tác này, "
        "hãy bỏ qua email này.\n"
    )
    html_body = _render_email_layout(
        badge_text="Bảo mật tài khoản",
        heading="Yêu cầu đặt lại mật khẩu đăng nhập",
        greeting_name=None,
        intro_html=(
            "<p style='margin:0;'>Hệ thống vừa nhận được yêu cầu khôi phục mật khẩu cho tài khoản "
            "của bạn trên <strong>Chatbot RAG luyện thi AWS SAA-C03</strong>. "
            "Hãy bấm vào nút bên dưới để thiết lập mật khẩu mới.</p>"
        ),
        info_rows=[
            ("Tài khoản yêu cầu", to_email),
            ("Thao tác", "Đặt lại mật khẩu đăng nhập"),
        ],
        cta_label="Đặt mật khẩu mới ngay",
        cta_url=reset_url,
        security_note=(
            "Lưu ý bảo mật: Liên kết chỉ có hiệu lực một lần. Nếu bạn không yêu cầu "
            "đặt lại mật khẩu, tài khoản của bạn vẫn an toàn và bạn có thể bỏ qua email này."
        ),
    )

    msg.set_content(plain_body)
    msg.add_alternative(html_body, subtype="html")
    _send_smtp_message(settings, msg)
