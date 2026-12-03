from __future__ import annotations

import mimetypes
from urllib.parse import unquote
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.responses import FileResponse

from app.api.admin_routes import require_admin
from app.api.deps import api_error, get_current_user
from app.core.admin import is_admin
from app.core.auth import AuthUser
from app.models.course_schemas import (
    CourseAdminDetail,
    CourseCreateRequest,
    CourseLearnerDetail,
    CourseLessonUpsertRequest,
    CourseListResponse,
    CourseMediaUploadResponse,
    CourseModuleCreateRequest,
    CourseModuleUpdateRequest,
    CourseQuizSubmitRequest,
    CourseQuizSubmitResponse,
    CourseSectionCreateRequest,
    CourseSectionUpdateRequest,
    CourseUpdateRequest,
    LessonProgressResponse,
    LessonProgressUpdateRequest,
)
from app.services.courses import CourseError, CourseService
from app.services.quiz import QuizNotConfigured

router = APIRouter(tags=["courses"])


def get_course_service() -> CourseService:
    return CourseService()


def _handle_course_error(exc: Exception) -> None:
    if isinstance(exc, CourseError):
        raise api_error(exc.status_code, exc.code, exc.message) from None
    if isinstance(exc, QuizNotConfigured):
        raise api_error(503, "courses_unavailable", str(exc)) from None
    raise exc


# ============================================================================
# PHÂN HỆ HỌC VIÊN (/courses)
# ============================================================================


@router.get(
    "/courses",
    response_model=CourseListResponse,
    summary="Danh sách khóa học cho học viên",
)
def learner_list_courses(
    user: AuthUser = Depends(get_current_user),
    service: CourseService = Depends(get_course_service),
) -> CourseListResponse:
    try:
        items = service.list_courses(user_id=user.id, include_unpublished=False)
    except Exception as exc:
        _handle_course_error(exc)
        raise
    return CourseListResponse(items=items, total=len(items))


@router.get(
    "/courses/media/{filename}",
    summary="Phát tệp Video / Âm thanh / Ảnh đã tải lên của khóa học",
    response_class=FileResponse,
)
def serve_course_media(filename: str) -> FileResponse:
    try:
        path = CourseService.resolve_media_file(filename)
    except CourseError as exc:
        raise api_error(exc.status_code, exc.code, exc.message) from None
    guessed_type, _ = mimetypes.guess_type(str(path))
    return FileResponse(
        path,
        media_type=guessed_type or "application/octet-stream",
        filename=path.name,
        content_disposition_type="inline",
    )


@router.get(
    "/courses/{course_id}",
    response_model=CourseLearnerDetail,
    summary="Chi tiết khóa học kèm tiến độ & trạng thái khóa tuần tự",
)
def learner_get_course(
    course_id: UUID,
    user: AuthUser = Depends(get_current_user),
    service: CourseService = Depends(get_course_service),
) -> CourseLearnerDetail:
    try:
        return service.get_course_for_learner(
            course_id,
            user.id,
            allow_unpublished=is_admin(user),
        )
    except Exception as exc:
        _handle_course_error(exc)
        raise


@router.post(
    "/courses/{course_id}/lessons/{lesson_id}/progress",
    response_model=LessonProgressResponse,
    summary="Cập nhật % xem Video/Audio hoặc đánh dấu hoàn thành bài học",
)
def learner_update_lesson_progress(
    course_id: UUID,
    lesson_id: UUID,
    payload: LessonProgressUpdateRequest,
    user: AuthUser = Depends(get_current_user),
    service: CourseService = Depends(get_course_service),
) -> LessonProgressResponse:
    try:
        return service.update_lesson_progress(
            course_id=course_id,
            lesson_id=lesson_id,
            user_id=user.id,
            payload=payload,
        )
    except Exception as exc:
        _handle_course_error(exc)
        raise


@router.post(
    "/courses/{course_id}/lessons/{lesson_id}/quiz-submit",
    response_model=CourseQuizSubmitResponse,
    summary="Nộp bài kiểm tra trắc nghiệm trong bài học và mở khóa bài tiếp theo",
)
def learner_submit_lesson_quiz(
    course_id: UUID,
    lesson_id: UUID,
    payload: CourseQuizSubmitRequest,
    user: AuthUser = Depends(get_current_user),
    service: CourseService = Depends(get_course_service),
) -> CourseQuizSubmitResponse:
    try:
        return service.submit_lesson_quiz(
            course_id=course_id,
            lesson_id=lesson_id,
            user_id=user.id,
            payload=payload,
        )
    except Exception as exc:
        _handle_course_error(exc)
        raise


# ============================================================================
# PHÂN HỆ QUẢN TRỊ KHÓA HỌC (/admin/courses)
# ============================================================================


@router.get(
    "/admin/courses",
    response_model=CourseListResponse,
    summary="Danh sách toàn bộ khóa học (chỉ quản trị viên)",
)
def admin_list_courses(
    user: AuthUser = Depends(require_admin),
    service: CourseService = Depends(get_course_service),
) -> CourseListResponse:
    try:
        items = service.list_courses(user_id=None, include_unpublished=True)
    except Exception as exc:
        _handle_course_error(exc)
        raise
    return CourseListResponse(items=items, total=len(items))


@router.get(
    "/admin/courses/{course_id}",
    response_model=CourseAdminDetail,
    summary="Chi tiết cấu trúc 3 tầng khóa học (chỉ quản trị viên)",
)
def admin_get_course(
    course_id: UUID,
    user: AuthUser = Depends(require_admin),
    service: CourseService = Depends(get_course_service),
) -> CourseAdminDetail:
    try:
        return service.get_course_admin(course_id)
    except Exception as exc:
        _handle_course_error(exc)
        raise


@router.post(
    "/admin/courses",
    response_model=CourseAdminDetail,
    status_code=status.HTTP_201_CREATED,
    summary="Tạo khóa học mới (chỉ quản trị viên)",
)
def admin_create_course(
    payload: CourseCreateRequest,
    user: AuthUser = Depends(require_admin),
    service: CourseService = Depends(get_course_service),
) -> CourseAdminDetail:
    try:
        return service.create_course(payload, created_by=user.id)
    except Exception as exc:
        _handle_course_error(exc)
        raise


@router.patch(
    "/admin/courses/{course_id}",
    response_model=CourseAdminDetail,
    summary="Cập nhật cài đặt khóa học (chỉ quản trị viên)",
)
def admin_update_course(
    course_id: UUID,
    payload: CourseUpdateRequest,
    user: AuthUser = Depends(require_admin),
    service: CourseService = Depends(get_course_service),
) -> CourseAdminDetail:
    try:
        return service.update_course(course_id, payload)
    except Exception as exc:
        _handle_course_error(exc)
        raise


@router.delete(
    "/admin/courses/{course_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    summary="Xóa khóa học (chỉ quản trị viên)",
)
def admin_delete_course(
    course_id: UUID,
    user: AuthUser = Depends(require_admin),
    service: CourseService = Depends(get_course_service),
) -> Response:
    try:
        service.delete_course(course_id)
    except Exception as exc:
        _handle_course_error(exc)
        raise
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/admin/courses/upload-media",
    response_model=CourseMediaUploadResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Tải tệp Video / Âm thanh / Ảnh bìa cho khóa học (chỉ quản trị viên)",
)
async def admin_upload_course_media(
    request: Request,
    filename: str = Query(..., min_length=1, max_length=255),
    user: AuthUser = Depends(require_admin),
) -> CourseMediaUploadResponse:
    content = await request.body()
    decoded_name = unquote(filename)
    try:
        stored_name, kind, size_bytes = CourseService.save_uploaded_media(
            decoded_name, content
        )
    except CourseError as exc:
        raise api_error(exc.status_code, exc.code, exc.message) from None
    return CourseMediaUploadResponse(
        url=f"/courses/media/{stored_name}",
        filename=stored_name,
        media_kind=kind,  # type: ignore[arg-type]
        size_bytes=size_bytes,
    )


# -- Module endpoints --------------------------------------------------------


@router.post(
    "/admin/courses/{course_id}/modules",
    response_model=CourseAdminDetail,
    status_code=status.HTTP_201_CREATED,
    summary="Thêm Module mới vào khóa học",
)
def admin_create_module(
    course_id: UUID,
    payload: CourseModuleCreateRequest,
    user: AuthUser = Depends(require_admin),
    service: CourseService = Depends(get_course_service),
) -> CourseAdminDetail:
    try:
        return service.create_module(course_id, payload)
    except Exception as exc:
        _handle_course_error(exc)
        raise


@router.patch(
    "/admin/courses/modules/{module_id}",
    response_model=CourseAdminDetail,
    summary="Cập nhật Module",
)
def admin_update_module(
    module_id: UUID,
    payload: CourseModuleUpdateRequest,
    user: AuthUser = Depends(require_admin),
    service: CourseService = Depends(get_course_service),
) -> CourseAdminDetail:
    try:
        return service.update_module(module_id, payload)
    except Exception as exc:
        _handle_course_error(exc)
        raise


@router.delete(
    "/admin/courses/modules/{module_id}",
    response_model=CourseAdminDetail,
    summary="Xóa Module",
)
def admin_delete_module(
    module_id: UUID,
    user: AuthUser = Depends(require_admin),
    service: CourseService = Depends(get_course_service),
) -> CourseAdminDetail:
    try:
        return service.delete_module(module_id)
    except Exception as exc:
        _handle_course_error(exc)
        raise


# -- Section (Phần có đề mục) endpoints --------------------------------------


@router.post(
    "/admin/courses/modules/{module_id}/sections",
    response_model=CourseAdminDetail,
    status_code=status.HTTP_201_CREATED,
    summary="Thêm Phần có đề mục vào Module",
)
def admin_create_section(
    module_id: UUID,
    payload: CourseSectionCreateRequest,
    user: AuthUser = Depends(require_admin),
    service: CourseService = Depends(get_course_service),
) -> CourseAdminDetail:
    try:
        return service.create_section(module_id, payload)
    except Exception as exc:
        _handle_course_error(exc)
        raise


@router.patch(
    "/admin/courses/sections/{section_id}",
    response_model=CourseAdminDetail,
    summary="Cập nhật Phần có đề mục",
)
def admin_update_section(
    section_id: UUID,
    payload: CourseSectionUpdateRequest,
    user: AuthUser = Depends(require_admin),
    service: CourseService = Depends(get_course_service),
) -> CourseAdminDetail:
    try:
        return service.update_section(section_id, payload)
    except Exception as exc:
        _handle_course_error(exc)
        raise


@router.delete(
    "/admin/courses/sections/{section_id}",
    response_model=CourseAdminDetail,
    summary="Xóa Phần có đề mục",
)
def admin_delete_section(
    section_id: UUID,
    user: AuthUser = Depends(require_admin),
    service: CourseService = Depends(get_course_service),
) -> CourseAdminDetail:
    try:
        return service.delete_section(section_id)
    except Exception as exc:
        _handle_course_error(exc)
        raise


# -- Lesson endpoints --------------------------------------------------------


@router.post(
    "/admin/courses/sections/{section_id}/lessons",
    response_model=CourseAdminDetail,
    status_code=status.HTTP_201_CREATED,
    summary="Thêm bài học mới vào Phần",
)
def admin_create_lesson(
    section_id: UUID,
    payload: CourseLessonUpsertRequest,
    user: AuthUser = Depends(require_admin),
    service: CourseService = Depends(get_course_service),
) -> CourseAdminDetail:
    try:
        return service.create_lesson(section_id, payload)
    except Exception as exc:
        _handle_course_error(exc)
        raise


@router.patch(
    "/admin/courses/lessons/{lesson_id}",
    response_model=CourseAdminDetail,
    summary="Cập nhật bài học",
)
def admin_update_lesson(
    lesson_id: UUID,
    payload: CourseLessonUpsertRequest,
    user: AuthUser = Depends(require_admin),
    service: CourseService = Depends(get_course_service),
) -> CourseAdminDetail:
    try:
        return service.update_lesson(lesson_id, payload)
    except Exception as exc:
        _handle_course_error(exc)
        raise


@router.delete(
    "/admin/courses/lessons/{lesson_id}",
    response_model=CourseAdminDetail,
    summary="Xóa bài học",
)
def admin_delete_lesson(
    lesson_id: UUID,
    user: AuthUser = Depends(require_admin),
    service: CourseService = Depends(get_course_service),
) -> CourseAdminDetail:
    try:
        return service.delete_lesson(lesson_id)
    except Exception as exc:
        _handle_course_error(exc)
        raise
