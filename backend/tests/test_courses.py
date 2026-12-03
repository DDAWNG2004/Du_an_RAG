from __future__ import annotations

from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.admin_routes import require_admin
from app.api.deps import get_current_user
from app.core.auth import AuthUser
from app.main import create_app
from app.models.course_schemas import CourseCreateRequest, CourseLessonUpsertRequest
from app.services.courses import CourseError, CourseService


def test_course_create_schema_watch_percent_bounds() -> None:
    valid = CourseCreateRequest(
        title="Khóa học AWS SAA-C03",
        require_sequential=True,
        require_media_watch=True,
        min_watch_percent=65,
    )
    assert valid.min_watch_percent == 65

    with pytest.raises(ValidationError):
        CourseCreateRequest(title="Test", min_watch_percent=0)

    with pytest.raises(ValidationError):
        CourseCreateRequest(title="Test", min_watch_percent=101)


def test_lesson_schema_content_and_inline_quiz() -> None:
    content = CourseLessonUpsertRequest(
        title="Bài 1.1: IAM & VPC",
        lesson_type="content",
        video_source="url",
        video_url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        audio_source="upload",
        audio_url="/courses/media/audio_demo.mp3",
        content_markdown="### Tóm tắt bài giảng\nNội dung đoạn văn đi kèm video và audio.",
    )
    assert content.video_source == "url"
    assert content.audio_source == "upload"
    assert content.content_markdown is not None

    with pytest.raises(ValidationError):
        CourseLessonUpsertRequest(
            title="Bài test rỗng",
            lesson_type="quiz",
            quiz_questions=[],
        )

    quiz_lesson = CourseLessonUpsertRequest(
        title="Bài kiểm tra cuối chương",
        lesson_type="quiz",
        passing_score=75,
        quiz_questions=[
            {
                "question": "Dịch vụ nào bảo mật tài khoản Root tốt nhất? (Chọn 2)",
                "options": [
                    {"label": "A", "text": "Bật MFA"},
                    {"label": "B", "text": "Tạo Access Key"},
                    {"label": "C", "text": "Xóa Access Key của Root"},
                ],
                "correct_answers": ["A", "C"],
                "explanation": "Cần bật MFA và xóa Access Key của Root.",
            }
        ],
    )
    assert quiz_lesson.passing_score == 75
    assert quiz_lesson.quiz_questions[0].correct_answers == ["A", "C"]


def test_media_upload_validation_and_path_traversal_guard() -> None:
    with pytest.raises(CourseError) as exc_info:
        CourseService.save_uploaded_media("malware.exe", b"1234")
    assert exc_info.value.code == "unsupported_media_type"

    with pytest.raises(CourseError) as exc_info2:
        CourseService.resolve_media_file("../.env")
    assert exc_info2.value.code == "invalid_filename"


def test_course_endpoints_registered_and_protected() -> None:
    app = create_app()
    paths = {route.path for route in app.routes}
    assert "/courses" in paths
    assert "/courses/{course_id}" in paths
    assert "/courses/{course_id}/lessons/{lesson_id}/progress" in paths
    assert "/courses/{course_id}/lessons/{lesson_id}/quiz-submit" in paths
    assert "/admin/courses" in paths
    assert "/admin/courses/upload-media" in paths

    with pytest.raises(HTTPException) as exc1:
        get_current_user(None)
    assert exc1.value.status_code == 401

    regular_user = AuthUser(id=uuid4(), email="learner@example.com")
    with pytest.raises(HTTPException) as exc2:
        require_admin(regular_user)
    assert exc2.value.status_code == 403
