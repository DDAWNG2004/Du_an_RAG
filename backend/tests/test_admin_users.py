from __future__ import annotations

from uuid import UUID

import httpx
import pytest

from app.core.config import Settings
from app.models.admin_schemas import AdminUserCreateRequest, AdminUserUpdateRequest
from app.services.admin_users import AdminUserError, AdminUserService

ACTOR_ID = UUID("11111111-1111-1111-1111-111111111111")
OTHER_ID = UUID("22222222-2222-2222-2222-222222222222")


def _settings() -> Settings:
    return Settings(
        supabase_url="https://example.supabase.co",
        supabase_anon_key="anon-key",
        supabase_service_role_key="service-role-key",
        admin_emails="admin@example.com",
    )


def test_list_users_parses_supabase_admin_payload(monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/auth/v1/admin/users"
        return httpx.Response(
            200,
            json={
                "users": [
                    {
                        "id": str(ACTOR_ID),
                        "email": "admin@example.com",
                        "email_confirmed_at": "2026-11-20T00:00:00Z",
                        "created_at": "2026-11-20T00:00:00Z",
                        "user_metadata": {"full_name": "Admin User"},
                    },
                    {
                        "id": str(OTHER_ID),
                        "email": "student@example.com",
                        "banned_until": "2099-01-01T00:00:00Z",
                        "user_metadata": {"full_name": "Student", "provider": "google"},
                    },
                ]
            },
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    svc = AdminUserService(settings=_settings(), client=client)
    monkeypatch.setattr(svc, "_activity_counts", lambda: ({str(ACTOR_ID): 3}, {str(OTHER_ID): 5}))

    users = svc.list_users()
    assert len(users) == 2
    assert users[0].email == "admin@example.com"
    assert users[0].is_admin is True
    assert users[0].session_count == 3
    assert users[1].email == "student@example.com"
    assert users[1].is_banned is True
    assert users[1].provider == "google"
    assert users[1].attempt_count == 5


def test_self_protection_guards_prevent_demote_ban_or_delete():
    svc = AdminUserService(settings=_settings())

    with pytest.raises(AdminUserError) as exc_demote:
        svc.update_user(
            ACTOR_ID,
            AdminUserUpdateRequest(is_admin=False),
            actor_id=ACTOR_ID,
        )
    assert exc_demote.value.code == "cannot_demote_self"

    with pytest.raises(AdminUserError) as exc_ban:
        svc.update_user(
            ACTOR_ID,
            AdminUserUpdateRequest(is_banned=True),
            actor_id=ACTOR_ID,
        )
    assert exc_ban.value.code == "cannot_ban_self"

    with pytest.raises(AdminUserError) as exc_del:
        svc.delete_user(ACTOR_ID, actor_id=ACTOR_ID)
    assert exc_del.value.code == "cannot_delete_self"


def test_create_user_validates_email_and_password():
    svc = AdminUserService(settings=_settings())
    with pytest.raises(AdminUserError) as exc_email:
        svc.create_user(AdminUserCreateRequest(email="bad-email", password="password123"))
    assert exc_email.value.code == "invalid_email"
