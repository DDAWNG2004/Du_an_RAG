from __future__ import annotations

from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from app.services.auth_flows import (
    AuthFlowError,
    GoogleUserInfo,
    build_google_authorize_url,
    safe_next_path,
    sign_oauth_state,
    verify_oauth_state,
)


def _make_settings(**overrides) -> Settings:
    defaults = dict(
        supabase_url="https://example.supabase.co",
        supabase_anon_key="anon-key",
        supabase_service_role_key="service-role-key",
        google_client_id="client-id.apps.googleusercontent.com",
        google_client_secret="super-secret",
        google_redirect_uri="http://localhost:8000/auth/google/callback",
        frontend_url="http://localhost:3000",
        smtp_host="smtp.gmail.com",
        smtp_port=587,
        smtp_user="sender@gmail.com",
        smtp_password="abcd efgh ijkl mnop",
        smtp_from_email="sender@gmail.com",
    )
    defaults.update(overrides)
    return Settings(**defaults)


def test_oauth_state_roundtrip_and_tamper_detection():
    state = sign_oauth_state("secret-key", "/quiz?domain=1")
    assert verify_oauth_state("secret-key", state) == "/quiz?domain=1"

    with pytest.raises(AuthFlowError):
        verify_oauth_state("wrong-key", state)

    expired = sign_oauth_state("secret-key", "/chat", ttl_seconds=-5)
    with pytest.raises(AuthFlowError):
        verify_oauth_state("secret-key", expired)


def test_safe_next_path_rejects_external_redirects():
    assert safe_next_path("/history") == "/history"
    assert safe_next_path("https://evil.com") == "/chat"
    assert safe_next_path("//evil.com") == "/chat"
    assert safe_next_path(None) == "/chat"


def test_build_google_authorize_url_contains_expected_params():
    settings = _make_settings()
    url = build_google_authorize_url(settings, "/chat")
    parsed = urlparse(url)
    params = parse_qs(parsed.query)
    assert parsed.netloc == "accounts.google.com"
    assert params["client_id"] == ["client-id.apps.googleusercontent.com"]
    assert params["redirect_uri"] == ["http://localhost:8000/auth/google/callback"]
    assert params["response_type"] == ["code"]
    assert verify_oauth_state("super-secret", params["state"][0]) == "/chat"


def test_google_login_and_callback_routes(monkeypatch):
    settings = _make_settings()
    monkeypatch.setattr("app.api.auth_routes.get_settings", lambda: settings)
    monkeypatch.setattr(
        "app.api.auth_routes.exchange_google_code",
        lambda _s, _c: GoogleUserInfo(
            email="student@gmail.com", email_verified=True, name="Student"
        ),
    )
    monkeypatch.setattr(
        "app.api.auth_routes.generate_supabase_link_token",
        lambda _s, **_kw: "hashed-magic-token",
    )

    client = TestClient(create_app())
    login_resp = client.get("/auth/google/login?next=/quiz", follow_redirects=False)
    assert login_resp.status_code == 302
    state = parse_qs(urlparse(login_resp.headers["location"]).query)["state"][0]

    cb_resp = client.get(
        f"/auth/google/callback?code=auth-code-123&state={state}",
        follow_redirects=False,
    )
    assert cb_resp.status_code == 302
    loc = urlparse(cb_resp.headers["location"])
    qs = parse_qs(loc.query)
    assert loc.path == "/auth/callback"
    assert qs["token_hash"] == ["hashed-magic-token"]
    assert qs["type"] == ["magiclink"]
    assert qs["next"] == ["/quiz"]


def test_forgot_password_sends_reset_email(monkeypatch):
    settings = _make_settings()
    sent: list[tuple[str, str]] = []
    monkeypatch.setattr("app.api.auth_routes.get_settings", lambda: settings)
    monkeypatch.setattr(
        "app.api.auth_routes.generate_supabase_link_token",
        lambda _s, **_kw: "hashed-recovery-token",
    )
    monkeypatch.setattr(
        "app.api.auth_routes.send_password_reset_email",
        lambda _s, *, to_email, reset_url: sent.append((to_email, reset_url)),
    )

    client = TestClient(create_app())
    resp = client.post("/auth/forgot-password", json={"email": "student@gmail.com"})
    assert resp.status_code == 200
    assert len(sent) == 1
    assert sent[0][0] == "student@gmail.com"
    assert "token_hash=hashed-recovery-token" in sent[0][1]
    assert "type=recovery" in sent[0][1]

    invalid_resp = client.post("/auth/forgot-password", json={"email": "not-an-email"})
    assert invalid_resp.status_code == 422


def test_signup_sends_branded_confirmation_email(monkeypatch):
    settings = _make_settings()
    sent: list[dict[str, str]] = []
    monkeypatch.setattr("app.api.auth_routes.get_settings", lambda: settings)
    monkeypatch.setattr(
        "app.api.auth_routes.generate_supabase_link_token",
        lambda _s, **_kw: "hashed-signup-token",
    )
    monkeypatch.setattr(
        "app.api.auth_routes.send_signup_confirmation_email",
        lambda _s, *, to_email, full_name, phone, confirm_url: sent.append(
            {
                "to_email": to_email,
                "full_name": full_name,
                "phone": phone,
                "confirm_url": confirm_url,
            }
        ),
    )

    client = TestClient(create_app())
    resp = client.post(
        "/auth/signup",
        json={
            "full_name": "Nguyễn Văn A",
            "phone": "0912 345 678",
            "email": "newstudent@gmail.com",
            "password": "password123",
            "next": "/chat",
        },
    )
    assert resp.status_code == 201
    assert len(sent) == 1
    assert sent[0]["to_email"] == "newstudent@gmail.com"
    assert sent[0]["full_name"] == "Nguyễn Văn A"
    assert sent[0]["phone"] == "0912 345 678"
    assert "token_hash=hashed-signup-token" in sent[0]["confirm_url"]
    assert "type=signup" in sent[0]["confirm_url"]

    bad_phone = client.post(
        "/auth/signup",
        json={
            "full_name": "Nguyễn Văn A",
            "phone": "abc",
            "email": "newstudent@gmail.com",
            "password": "password123",
        },
    )
    assert bad_phone.status_code == 422
