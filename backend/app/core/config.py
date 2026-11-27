from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[3]
ENV_FILE = REPO_ROOT / ".env"


class Settings(BaseSettings):
    """Cấu hình đọc từ biến môi trường, ưu tiên tệp .env ở thư mục gốc repo."""

    model_config = SettingsConfigDict(
        env_file=ENV_FILE,
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # Gemini chỉ dùng cho embedding 768 chiều.
    gemini_api_key: str = ""
    deepseek_api_key: str = ""
    deepseek_base_url: str = "https://api.deepseek.com/v1"
    deepseek_model: str = "deepseek-chat"
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""
    database_url: str = ""
    # Danh sách email quản trị, phân tách bằng dấu phẩy; rỗng nghĩa là không ai.
    admin_emails: str = ""

    # Google OAuth 2.0 (đăng nhập bằng Gmail)
    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = "http://localhost:8000/auth/google/callback"
    frontend_url: str = "http://localhost:3000"

    # Gmail SMTP (gửi email đặt lại mật khẩu)
    smtp_host: str = "smtp.gmail.com"
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from_email: str = ""
    smtp_from_name: str = "AWS SAA-C03 RAG"

    @property
    def admin_email_set(self) -> frozenset[str]:
        return frozenset(
            email.strip().lower() for email in self.admin_emails.split(",") if email.strip()
        )

    @property
    def has_gemini_api_key(self) -> bool:
        return bool(self.gemini_api_key)

    @property
    def has_deepseek_api_key(self) -> bool:
        return bool(self.deepseek_api_key)

    @property
    def has_supabase_config(self) -> bool:
        return bool(self.supabase_url and self.supabase_anon_key)

    @property
    def has_google_oauth(self) -> bool:
        return bool(self.google_client_id.strip() and self.google_client_secret.strip())

    @property
    def has_smtp_config(self) -> bool:
        return bool(
            self.smtp_host.strip() and self.smtp_user.strip() and self.smtp_password.strip()
        )


def get_settings() -> Settings:
    return Settings()
