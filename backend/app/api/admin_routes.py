from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from pydantic import ValidationError

from app.api.deps import api_error, get_current_user
from app.core.admin import is_admin
from app.core.auth import AuthUser
from app.models.admin_schemas import (
    AdminDailyPoint,
    AdminStatsResponse,
    AdminTotals,
    AdminUserCreateRequest,
    AdminUserItem,
    AdminUserListResponse,
    AdminUserUpdateRequest,
)
from app.models.quiz_schemas import (
    QuizTestAdminDetail,
    QuizTestImportResponse,
    QuizTestListResponse,
    QuizTestSummary,
    QuizTestUpsertRequest,
)
from app.services.admin_stats import AdminStatsNotConfigured, AdminStatsService
from app.services.admin_users import AdminUserError, AdminUserService
from app.services.quiz import QuizNotConfigured
from app.services.quiz_tests import (
    QuizTestNotFound,
    QuizTestService,
    coerce_import_payload,
)

router = APIRouter(tags=["admin"])


def require_admin(user: AuthUser = Depends(get_current_user)) -> AuthUser:
    if not is_admin(user):
        raise api_error(403, "admin_required", "Bạn không có quyền truy cập trang quản trị.")
    return user


def get_admin_stats_service() -> AdminStatsService:
    return AdminStatsService()


def get_admin_quiz_test_service() -> QuizTestService:
    return QuizTestService()


def get_admin_user_service() -> AdminUserService:
    return AdminUserService()


@router.get(
    "/admin/stats",
    response_model=AdminStatsResponse,
    summary="Thống kê vận hành (chỉ quản trị viên)",
)
def admin_stats(
    days: int = Query(default=30, ge=1, le=365),
    user: AuthUser = Depends(require_admin),
    service: AdminStatsService = Depends(get_admin_stats_service),
) -> AdminStatsResponse:
    try:
        data = service.stats(days)
    except AdminStatsNotConfigured as exc:
        raise api_error(503, "admin_stats_unavailable", str(exc)) from None
    return AdminStatsResponse(
        period_days=data["period_days"],
        totals=AdminTotals(**data["totals"]),
        daily=[AdminDailyPoint(**point) for point in data["daily"]],
        generated_at=data["generated_at"],
    )


@router.get(
    "/admin/tests",
    response_model=QuizTestListResponse,
    summary="Danh sách bài test (chỉ quản trị viên)",
)
def admin_list_tests(
    user: AuthUser = Depends(require_admin),
    service: QuizTestService = Depends(get_admin_quiz_test_service),
) -> QuizTestListResponse:
    try:
        items = service.list_tests()
    except QuizNotConfigured as exc:
        raise api_error(503, "quiz_unavailable", str(exc)) from None
    return QuizTestListResponse(items=items, total=len(items))


@router.get(
    "/admin/tests/{test_id}",
    response_model=QuizTestAdminDetail,
    summary="Chi tiết bài test kèm đáp án đúng (chỉ quản trị viên)",
)
def admin_get_test(
    test_id: UUID,
    user: AuthUser = Depends(require_admin),
    service: QuizTestService = Depends(get_admin_quiz_test_service),
) -> QuizTestAdminDetail:
    try:
        return service.get_test_admin(test_id)
    except QuizTestNotFound as exc:
        raise api_error(404, "test_not_found", str(exc)) from None
    except QuizNotConfigured as exc:
        raise api_error(503, "quiz_unavailable", str(exc)) from None


@router.post(
    "/admin/tests",
    response_model=QuizTestAdminDetail,
    status_code=status.HTTP_201_CREATED,
    summary="Tạo bài test mới (chỉ quản trị viên)",
)
def admin_create_test(
    payload: QuizTestUpsertRequest,
    user: AuthUser = Depends(require_admin),
    service: QuizTestService = Depends(get_admin_quiz_test_service),
) -> QuizTestAdminDetail:
    try:
        return service.create_test(payload, created_by=user.id)
    except QuizNotConfigured as exc:
        raise api_error(503, "quiz_unavailable", str(exc)) from None


@router.post(
    "/admin/tests/import",
    response_model=QuizTestImportResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Nhập nhanh một hoặc nhiều bài test từ file JSON (chỉ quản trị viên)",
)
def admin_import_tests(
    payload: dict[str, Any] | list[Any],
    default_title: str | None = Query(default=None),
    default_duration_minutes: int = Query(default=30, ge=1, le=600),
    user: AuthUser = Depends(require_admin),
    service: QuizTestService = Depends(get_admin_quiz_test_service),
) -> QuizTestImportResponse:
    try:
        upserts = coerce_import_payload(
            payload,
            default_title=default_title,
            default_duration_minutes=default_duration_minutes,
        )
    except (ValueError, ValidationError) as exc:
        raise api_error(422, "invalid_quiz_json", f"Dữ liệu JSON không hợp lệ: {exc}") from None

    created_summaries: list[QuizTestSummary] = []
    try:
        for item in upserts:
            detail = service.create_test(item, created_by=user.id)
            created_summaries.append(
                QuizTestSummary(
                    id=detail.id,
                    title=detail.title,
                    description=detail.description,
                    duration_minutes=detail.duration_minutes,
                    question_count=detail.question_count,
                    multi_answer_count=detail.multi_answer_count,
                    created_at=detail.created_at,
                    updated_at=detail.updated_at,
                )
            )
    except QuizNotConfigured as exc:
        raise api_error(503, "quiz_unavailable", str(exc)) from None

    return QuizTestImportResponse(imported=len(created_summaries), items=created_summaries)


@router.put(
    "/admin/tests/{test_id}",
    response_model=QuizTestAdminDetail,
    summary="Cập nhật bài test (chỉ quản trị viên)",
)
@router.patch(
    "/admin/tests/{test_id}",
    response_model=QuizTestAdminDetail,
    summary="Cập nhật bài test (chỉ quản trị viên)",
)
def admin_update_test(
    test_id: UUID,
    payload: QuizTestUpsertRequest,
    user: AuthUser = Depends(require_admin),
    service: QuizTestService = Depends(get_admin_quiz_test_service),
) -> QuizTestAdminDetail:
    try:
        return service.update_test(test_id, payload)
    except QuizTestNotFound as exc:
        raise api_error(404, "test_not_found", str(exc)) from None
    except QuizNotConfigured as exc:
        raise api_error(503, "quiz_unavailable", str(exc)) from None


@router.delete(
    "/admin/tests/{test_id}",
    summary="Xóa bài test (chỉ quản trị viên)",
)
def admin_delete_test(
    test_id: UUID,
    user: AuthUser = Depends(require_admin),
    service: QuizTestService = Depends(get_admin_quiz_test_service),
) -> dict[str, bool]:
    try:
        service.delete_test(test_id)
    except QuizTestNotFound as exc:
        raise api_error(404, "test_not_found", str(exc)) from None
    except QuizNotConfigured as exc:
        raise api_error(503, "quiz_unavailable", str(exc)) from None
    return {"deleted": True}


# -- Quản lý tài khoản người dùng ---------------------------------------------


@router.get(
    "/admin/users",
    response_model=AdminUserListResponse,
    summary="Danh sách tài khoản người dùng (chỉ quản trị viên)",
)
def admin_list_users(
    user: AuthUser = Depends(require_admin),
    service: AdminUserService = Depends(get_admin_user_service),
) -> AdminUserListResponse:
    try:
        items = service.list_users()
    except AdminUserError as exc:
        raise api_error(exc.status_code, exc.code, str(exc)) from None
    return AdminUserListResponse(items=items, total=len(items))


@router.post(
    "/admin/users",
    response_model=AdminUserItem,
    status_code=status.HTTP_201_CREATED,
    summary="Tạo tài khoản người dùng mới (chỉ quản trị viên)",
)
def admin_create_user(
    payload: AdminUserCreateRequest,
    user: AuthUser = Depends(require_admin),
    service: AdminUserService = Depends(get_admin_user_service),
) -> AdminUserItem:
    try:
        return service.create_user(payload)
    except AdminUserError as exc:
        raise api_error(exc.status_code, exc.code, str(exc)) from None


@router.patch(
    "/admin/users/{target_user_id}",
    response_model=AdminUserItem,
    summary="Cập nhật thông tin, quyền, mật khẩu hoặc khóa tài khoản (chỉ quản trị viên)",
)
def admin_update_user(
    target_user_id: UUID,
    payload: AdminUserUpdateRequest,
    user: AuthUser = Depends(require_admin),
    service: AdminUserService = Depends(get_admin_user_service),
) -> AdminUserItem:
    try:
        return service.update_user(target_user_id, payload, actor_id=user.id)
    except AdminUserError as exc:
        raise api_error(exc.status_code, exc.code, str(exc)) from None


@router.delete(
    "/admin/users/{target_user_id}",
    summary="Xóa tài khoản người dùng (chỉ quản trị viên)",
)
def admin_delete_user(
    target_user_id: UUID,
    user: AuthUser = Depends(require_admin),
    service: AdminUserService = Depends(get_admin_user_service),
) -> dict[str, bool]:
    try:
        service.delete_user(target_user_id, actor_id=user.id)
    except AdminUserError as exc:
        raise api_error(exc.status_code, exc.code, str(exc)) from None
    return {"deleted": True}
