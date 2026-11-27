from __future__ import annotations

import logging
import os
import re
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import httpx
from psycopg.rows import dict_row

from app.core.auth import supabase_api_base
from app.core.config import ENV_FILE, Settings, get_settings
from app.models.admin_schemas import (
    AdminUserCreateRequest,
    AdminUserItem,
    AdminUserUpdateRequest,
)
from app.services.sessions.pool import ConnectionPool, get_pool

logger = logging.getLogger(__name__)

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class AdminUserError(RuntimeError):
    """Lỗi khi thao tác quản lý tài khoản người dùng."""

    def __init__(self, message: str, *, code: str = "admin_user_error", status_code: int = 400):
        super().__init__(message)
        self.code = code
        self.status_code = status_code


def _is_future_timestamp(raw: Any) -> bool:
    if not isinstance(raw, str) or not raw.strip() or raw.startswith("0001-"):
        return False
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return dt > datetime.now(UTC)
    except ValueError:
        return False


def _sync_admin_email_in_env(email: str, *, grant: bool) -> None:
    """Cập nhật danh sách ADMIN_EMAILS trong .env và biến môi trường của tiến trình."""
    clean_email = email.strip().lower()
    if not clean_email:
        return
    settings = get_settings()
    current = set(settings.admin_email_set)
    if grant:
        current.add(clean_email)
    else:
        current.discard(clean_email)

    ordered = sorted(current)
    new_value = ",".join(ordered)
    os.environ["ADMIN_EMAILS"] = new_value

    try:
        if ENV_FILE.exists():
            content = ENV_FILE.read_text(encoding="utf-8")
            if re.search(r"^ADMIN_EMAILS=.*$", content, flags=re.MULTILINE):
                updated = re.sub(
                    r"^ADMIN_EMAILS=.*$",
                    f"ADMIN_EMAILS={new_value}",
                    content,
                    count=1,
                    flags=re.MULTILINE,
                )
            else:
                updated = content.rstrip() + f"\nADMIN_EMAILS={new_value}\n"
            ENV_FILE.write_text(updated, encoding="utf-8")
    except OSError as exc:
        logger.warning("Không ghi được ADMIN_EMAILS vào tệp .env: %s", exc)


class AdminUserService:
    def __init__(
        self,
        *,
        settings: Settings | None = None,
        pool: ConnectionPool | None = None,
        client: httpx.Client | None = None,
    ) -> None:
        self._settings = settings
        self._pool = pool
        self._client = client

    def _get_settings(self) -> Settings:
        return self._settings or get_settings()

    def _admin_headers(self) -> tuple[str, dict[str, str]]:
        settings = self._get_settings()
        base_url = supabase_api_base(settings.supabase_url)
        service_key = settings.supabase_service_role_key.strip()
        if not base_url or not service_key:
            raise AdminUserError(
                "Chưa cấu hình SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY.",
                code="supabase_not_configured",
                status_code=503,
            )
        headers = {
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "application/json",
        }
        return base_url, headers

    def _activity_counts(self) -> tuple[dict[str, int], dict[str, int]]:
        session_counts: dict[str, int] = {}
        attempt_counts: dict[str, int] = {}
        try:
            pool = self._pool or get_pool()
            with pool.connection() as conn:
                with conn.cursor(row_factory=dict_row) as cur:
                    cur.execute(
                        """
                        select user_id::text as uid, count(*)::int as cnt
                        from public.chat_sessions
                        where user_id is not null
                        group by user_id
                        """
                    )
                    for row in cur.fetchall():
                        session_counts[str(row["uid"])] = int(row["cnt"])

                    cur.execute(
                        """
                        select user_id::text as uid, count(*)::int as cnt
                        from public.quiz_attempts
                        where user_id is not null
                        group by user_id
                        """
                    )
                    for row in cur.fetchall():
                        attempt_counts[str(row["uid"])] = int(row["cnt"])
        except Exception as exc:
            logger.warning("Không truy vấn được thống kê hoạt động người dùng: %s", exc)
        return session_counts, attempt_counts

    def _map_user(
        self,
        raw: dict[str, Any],
        *,
        admin_emails: frozenset[str],
        session_counts: dict[str, int],
        attempt_counts: dict[str, int],
    ) -> AdminUserItem:
        uid = UUID(str(raw["id"]))
        uid_str = str(uid)
        email = str(raw.get("email") or "").strip()
        user_meta = raw.get("user_metadata") if isinstance(raw.get("user_metadata"), dict) else {}
        app_meta = raw.get("app_metadata") if isinstance(raw.get("app_metadata"), dict) else {}

        full_name = (
            str(user_meta.get("full_name")).strip()
            if isinstance(user_meta.get("full_name"), str) and user_meta.get("full_name").strip()
            else None
        )
        phone_val = user_meta.get("phone") or raw.get("phone")
        phone = str(phone_val).strip() if isinstance(phone_val, str) and phone_val.strip() else None
        study_goal = (
            str(user_meta.get("study_goal")).strip()
            if isinstance(user_meta.get("study_goal"), str) and user_meta.get("study_goal").strip()
            else None
        )
        provider = str(
            user_meta.get("provider") or app_meta.get("provider") or "email"
        ).strip().lower()

        email_confirmed = bool(raw.get("email_confirmed_at") or raw.get("confirmed_at"))
        is_banned = _is_future_timestamp(raw.get("banned_until"))

        return AdminUserItem(
            id=uid,
            email=email,
            full_name=full_name,
            phone=phone,
            study_goal=study_goal,
            provider=provider or "email",
            is_admin=bool(email.lower() in admin_emails),
            email_confirmed=email_confirmed,
            is_banned=is_banned,
            created_at=raw.get("created_at"),
            last_sign_in_at=raw.get("last_sign_in_at"),
            session_count=session_counts.get(uid_str, 0),
            attempt_count=attempt_counts.get(uid_str, 0),
        )

    def list_users(self) -> list[AdminUserItem]:
        base_url, headers = self._admin_headers()
        own_client = self._client is None
        http = self._client or httpx.Client(timeout=15.0)
        try:
            resp = http.get(
                f"{base_url}/auth/v1/admin/users",
                params={"page": 1, "per_page": 200},
                headers=headers,
            )
            if resp.status_code != 200:
                logger.warning("Supabase list users thất bại: HTTP %s", resp.status_code)
                raise AdminUserError(
                    "Không tải được danh sách tài khoản từ Supabase Auth.",
                    code="supabase_admin_error",
                    status_code=502,
                )
            body = resp.json() or {}
            raw_users = body.get("users") if isinstance(body, dict) else []
            if not isinstance(raw_users, list):
                raw_users = []
        except httpx.HTTPError as exc:
            raise AdminUserError(
                "Không kết nối được Supabase Auth.",
                code="supabase_network_error",
                status_code=502,
            ) from exc
        finally:
            if own_client:
                http.close()

        admin_emails = self._get_settings().admin_email_set
        session_counts, attempt_counts = self._activity_counts()
        items = [
            self._map_user(
                u,
                admin_emails=admin_emails,
                session_counts=session_counts,
                attempt_counts=attempt_counts,
            )
            for u in raw_users
            if isinstance(u, dict) and u.get("id")
        ]
        items.sort(
            key=lambda item: (
                not item.is_admin,
                -(item.created_at.timestamp() if item.created_at else 0.0),
            )
        )
        return items

    def create_user(self, payload: AdminUserCreateRequest) -> AdminUserItem:
        email = payload.email.strip().lower()
        if not _EMAIL_RE.match(email):
            raise AdminUserError(
                "Địa chỉ email không hợp lệ.", code="invalid_email", status_code=422
            )
        if len(payload.password) < 6:
            raise AdminUserError(
                "Mật khẩu cần tối thiểu 6 ký tự.", code="invalid_password", status_code=422
            )

        base_url, headers = self._admin_headers()
        user_meta: dict[str, Any] = {}
        if payload.full_name and payload.full_name.strip():
            user_meta["full_name"] = payload.full_name.strip()
        if payload.phone and payload.phone.strip():
            user_meta["phone"] = payload.phone.strip()

        own_client = self._client is None
        http = self._client or httpx.Client(timeout=15.0)
        try:
            resp = http.post(
                f"{base_url}/auth/v1/admin/users",
                headers=headers,
                json={
                    "email": email,
                    "password": payload.password,
                    "email_confirm": True,
                    "user_metadata": user_meta,
                },
            )
            if resp.status_code == 422:
                raise AdminUserError(
                    "Email này đã tồn tại trên hệ thống.",
                    code="user_already_exists",
                    status_code=409,
                )
            if resp.status_code not in (200, 201):
                logger.warning("Tạo người dùng thất bại: HTTP %s", resp.status_code)
                raise AdminUserError(
                    "Không tạo được tài khoản mới trên Supabase.",
                    code="supabase_create_failed",
                    status_code=502,
                )
            raw_user = resp.json() or {}
        except httpx.HTTPError as exc:
            raise AdminUserError(
                "Không kết nối được Supabase Auth.",
                code="supabase_network_error",
                status_code=502,
            ) from exc
        finally:
            if own_client:
                http.close()

        if payload.is_admin:
            _sync_admin_email_in_env(email, grant=True)

        admin_emails = self._get_settings().admin_email_set
        return self._map_user(
            raw_user,
            admin_emails=admin_emails,
            session_counts={},
            attempt_counts={},
        )

    def update_user(
        self,
        user_id: UUID,
        payload: AdminUserUpdateRequest,
        *,
        actor_id: UUID,
    ) -> AdminUserItem:
        if user_id == actor_id:
            if payload.is_admin is False:
                raise AdminUserError(
                    "Bạn không thể tự thu hồi quyền Quản trị viên của chính mình.",
                    code="cannot_demote_self",
                    status_code=400,
                )
            if payload.is_banned is True:
                raise AdminUserError(
                    "Bạn không thể tự khóa tài khoản đang đăng nhập của chính mình.",
                    code="cannot_ban_self",
                    status_code=400,
                )

        base_url, headers = self._admin_headers()
        own_client = self._client is None
        http = self._client or httpx.Client(timeout=15.0)
        try:
            get_resp = http.get(f"{base_url}/auth/v1/admin/users/{user_id}", headers=headers)
            if get_resp.status_code == 404:
                raise AdminUserError(
                    "Không tìm thấy tài khoản người dùng.",
                    code="user_not_found",
                    status_code=404,
                )
            if get_resp.status_code != 200:
                raise AdminUserError(
                    "Không đọc được thông tin tài khoản từ Supabase.",
                    code="supabase_get_failed",
                    status_code=502,
                )
            existing = get_resp.json() or {}
            existing_meta = (
                dict(existing.get("user_metadata"))
                if isinstance(existing.get("user_metadata"), dict)
                else {}
            )

            update_body: dict[str, Any] = {}
            meta_changed = False
            if payload.full_name is not None:
                existing_meta["full_name"] = payload.full_name.strip()
                meta_changed = True
            if payload.phone is not None:
                existing_meta["phone"] = payload.phone.strip()
                meta_changed = True
            if payload.study_goal is not None:
                existing_meta["study_goal"] = payload.study_goal.strip()
                meta_changed = True
            if meta_changed:
                update_body["user_metadata"] = existing_meta

            if payload.password is not None and payload.password.strip():
                if len(payload.password.strip()) < 6:
                    raise AdminUserError(
                        "Mật khẩu mới cần tối thiểu 6 ký tự.",
                        code="invalid_password",
                        status_code=422,
                    )
                update_body["password"] = payload.password.strip()

            if payload.is_banned is not None:
                update_body["ban_duration"] = "876000h" if payload.is_banned else "none"

            if payload.email_confirm is True:
                update_body["email_confirm"] = True

            if update_body:
                put_resp = http.put(
                    f"{base_url}/auth/v1/admin/users/{user_id}",
                    headers=headers,
                    json=update_body,
                )
                if put_resp.status_code != 200:
                    logger.warning("Cập nhật tài khoản thất bại: HTTP %s", put_resp.status_code)
                    raise AdminUserError(
                        "Không cập nhật được tài khoản trên Supabase.",
                        code="supabase_update_failed",
                        status_code=502,
                    )
                existing = put_resp.json() or existing
        except httpx.HTTPError as exc:
            raise AdminUserError(
                "Không kết nối được Supabase Auth.",
                code="supabase_network_error",
                status_code=502,
            ) from exc
        finally:
            if own_client:
                http.close()

        email = str(existing.get("email") or "").strip().lower()
        if payload.is_admin is not None and email:
            _sync_admin_email_in_env(email, grant=payload.is_admin)

        admin_emails = self._get_settings().admin_email_set
        session_counts, attempt_counts = self._activity_counts()
        return self._map_user(
            existing,
            admin_emails=admin_emails,
            session_counts=session_counts,
            attempt_counts=attempt_counts,
        )

    def delete_user(self, user_id: UUID, *, actor_id: UUID) -> bool:
        if user_id == actor_id:
            raise AdminUserError(
                "Bạn không thể tự xóa tài khoản đang đăng nhập của chính mình.",
                code="cannot_delete_self",
                status_code=400,
            )

        base_url, headers = self._admin_headers()
        own_client = self._client is None
        http = self._client or httpx.Client(timeout=15.0)
        email_to_remove: str | None = None
        try:
            get_resp = http.get(f"{base_url}/auth/v1/admin/users/{user_id}", headers=headers)
            if get_resp.status_code == 200:
                email_to_remove = str((get_resp.json() or {}).get("email") or "").strip().lower()

            del_resp = http.delete(f"{base_url}/auth/v1/admin/users/{user_id}", headers=headers)
            if del_resp.status_code == 404:
                raise AdminUserError(
                    "Không tìm thấy tài khoản cần xóa.",
                    code="user_not_found",
                    status_code=404,
                )
            if del_resp.status_code not in (200, 204):
                logger.warning("Xóa người dùng thất bại: HTTP %s", del_resp.status_code)
                raise AdminUserError(
                    "Không xóa được tài khoản trên Supabase.",
                    code="supabase_delete_failed",
                    status_code=502,
                )
        except httpx.HTTPError as exc:
            raise AdminUserError(
                "Không kết nối được Supabase Auth.",
                code="supabase_network_error",
                status_code=502,
            ) from exc
        finally:
            if own_client:
                http.close()

        if email_to_remove:
            _sync_admin_email_in_env(email_to_remove, grant=False)
        return True
