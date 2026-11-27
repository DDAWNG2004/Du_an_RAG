from __future__ import annotations

from typing import Any
from uuid import UUID, uuid4

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.models.quiz_schemas import (
    QuizQuestionOption,
    QuizTestAdminDetail,
    QuizTestQuestionAdmin,
    QuizTestResultItem,
    QuizTestSummary,
    QuizTestTakeQuestion,
    QuizTestTakeResponse,
    QuizTestUpsertRequest,
)
from app.services.quiz import QuizNotConfigured, attempt_score
from app.services.sessions.pool import ConnectionPool, get_pool


class QuizTestNotFound(RuntimeError):
    """Không tìm thấy bài test theo ID."""


def coerce_import_payload(
    raw: Any,
    *,
    default_title: str | None = None,
    default_duration_minutes: int = 30,
) -> list[QuizTestUpsertRequest]:
    """Chấp nhận file JSON gồm 1 đề, mảng nhiều đề hoặc mảng câu hỏi thuần."""
    if isinstance(raw, dict):
        if "tests" in raw and isinstance(raw["tests"], list):
            return [QuizTestUpsertRequest.model_validate(item) for item in raw["tests"]]
        if "questions" in raw and isinstance(raw["questions"], list):
            payload = dict(raw)
            if not payload.get("title"):
                payload["title"] = default_title or "Đề luyện tập nhập từ JSON"
            if not payload.get("duration_minutes"):
                payload["duration_minutes"] = default_duration_minutes
            return [QuizTestUpsertRequest.model_validate(payload)]
        raise ValueError("File JSON không có trường 'questions' hoặc 'tests' hợp lệ.")

    if isinstance(raw, list):
        if not raw:
            raise ValueError("File JSON rỗng.")
        first = raw[0]
        if isinstance(first, dict) and "questions" in first:
            return [QuizTestUpsertRequest.model_validate(item) for item in raw]
        return [
            QuizTestUpsertRequest.model_validate(
                {
                    "title": default_title or "Đề luyện tập nhập từ JSON",
                    "duration_minutes": default_duration_minutes,
                    "questions": raw,
                }
            )
        ]

    raise ValueError("Định dạng JSON không hợp lệ.")


def _serialize_questions(questions: list[QuizTestQuestionAdmin]) -> list[dict[str, Any]]:
    serialized: list[dict[str, Any]] = []
    for index, q in enumerate(questions):
        qid = (q.id or "").strip() or f"q-{index + 1}-{uuid4().hex[:8]}"
        serialized.append(
            {
                "id": qid,
                "question": q.question.strip(),
                "domain": q.domain.strip() if q.domain and q.domain.strip() else None,
                "options": [{"label": opt.label, "text": opt.text} for opt in q.options],
                "correct_answers": list(q.correct_answers),
                "explanation": (
                    q.explanation.strip() if q.explanation and q.explanation.strip() else None
                ),
            }
        )
    return serialized


def _parse_questions(raw_questions: Any) -> list[QuizTestQuestionAdmin]:
    if not isinstance(raw_questions, list):
        return []
    parsed: list[QuizTestQuestionAdmin] = []
    for index, item in enumerate(raw_questions):
        if not isinstance(item, dict):
            continue
        data = dict(item)
        if not data.get("id"):
            data["id"] = f"q-{index + 1}"
        parsed.append(QuizTestQuestionAdmin.model_validate(data))
    return parsed


def _build_summary(row: dict[str, Any]) -> QuizTestSummary:
    raw_questions = row.get("questions")
    questions = raw_questions if isinstance(raw_questions, list) else []
    multi_count = 0
    for q in questions:
        if isinstance(q, dict):
            corr = q.get("correct_answers")
            if isinstance(corr, list) and len(corr) > 1:
                multi_count += 1
    return QuizTestSummary(
        id=row["id"],
        title=row["title"],
        description=row.get("description"),
        duration_minutes=int(row["duration_minutes"]),
        question_count=len(questions),
        multi_answer_count=multi_count,
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _build_admin_detail(row: dict[str, Any]) -> QuizTestAdminDetail:
    summary = _build_summary(row)
    questions = _parse_questions(row.get("questions"))
    return QuizTestAdminDetail(
        **summary.model_dump(),
        questions=questions,
    )


class QuizTestService:
    def __init__(self, pool: ConnectionPool | None = None) -> None:
        self._pool = pool

    def _connection_pool(self) -> ConnectionPool:
        if self._pool is not None:
            return self._pool
        try:
            return get_pool()
        except ValueError as exc:
            raise QuizNotConfigured("Chưa cấu hình DATABASE_URL cho bài test") from exc

    def list_tests(self) -> list[QuizTestSummary]:
        with self._connection_pool().connection() as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """
                    select id, title, description, duration_minutes, questions,
                           created_at, updated_at
                    from public.quiz_tests
                    order by created_at desc
                    """
                )
                rows = cur.fetchall()
        return [_build_summary(row) for row in rows]

    def get_test_admin(self, test_id: UUID) -> QuizTestAdminDetail:
        with self._connection_pool().connection() as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """
                    select id, title, description, duration_minutes, questions,
                           created_at, updated_at
                    from public.quiz_tests
                    where id = %s
                    """,
                    (test_id,),
                )
                row = cur.fetchone()
        if row is None:
            raise QuizTestNotFound("Không tìm thấy bài test.")
        return _build_admin_detail(row)

    def get_test_for_taking(self, test_id: UUID) -> QuizTestTakeResponse:
        detail = self.get_test_admin(test_id)
        take_questions = [
            QuizTestTakeQuestion(
                id=q.id or f"q-{idx + 1}",
                question=q.question,
                domain=q.domain,
                options=[QuizQuestionOption(label=o.label, text=o.text) for o in q.options],
                max_select=max(1, len(q.correct_answers)),
            )
            for idx, q in enumerate(detail.questions)
        ]
        return QuizTestTakeResponse(
            id=detail.id,
            title=detail.title,
            description=detail.description,
            duration_minutes=detail.duration_minutes,
            questions=take_questions,
        )

    def create_test(
        self,
        payload: QuizTestUpsertRequest,
        *,
        created_by: UUID | None = None,
    ) -> QuizTestAdminDetail:
        test_id = uuid4()
        questions_json = _serialize_questions(payload.questions)
        with self._connection_pool().connection() as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """
                    insert into public.quiz_tests (
                        id, title, description, duration_minutes, questions, created_by
                    ) values (%s, %s, %s, %s, %s, %s)
                    returning id, title, description, duration_minutes, questions,
                              created_at, updated_at
                    """,
                    (
                        test_id,
                        payload.title.strip(),
                        payload.description.strip()
                        if payload.description and payload.description.strip()
                        else None,
                        payload.duration_minutes,
                        Jsonb(questions_json),
                        created_by,
                    ),
                )
                row = cur.fetchone()
        assert row is not None
        return _build_admin_detail(row)

    def update_test(
        self,
        test_id: UUID,
        payload: QuizTestUpsertRequest,
    ) -> QuizTestAdminDetail:
        questions_json = _serialize_questions(payload.questions)
        with self._connection_pool().connection() as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """
                    update public.quiz_tests
                    set title = %s,
                        description = %s,
                        duration_minutes = %s,
                        questions = %s,
                        updated_at = now()
                    where id = %s
                    returning id, title, description, duration_minutes, questions,
                              created_at, updated_at
                    """,
                    (
                        payload.title.strip(),
                        payload.description.strip()
                        if payload.description and payload.description.strip()
                        else None,
                        payload.duration_minutes,
                        Jsonb(questions_json),
                        test_id,
                    ),
                )
                row = cur.fetchone()
        if row is None:
            raise QuizTestNotFound("Không tìm thấy bài test để cập nhật.")
        return _build_admin_detail(row)

    def delete_test(self, test_id: UUID) -> bool:
        with self._connection_pool().connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "delete from public.quiz_tests where id = %s returning id",
                    (test_id,),
                )
                deleted = cur.fetchone() is not None
        if not deleted:
            raise QuizTestNotFound("Không tìm thấy bài test để xóa.")
        return True

    def submit_test(
        self,
        user_id: UUID,
        test_id: UUID,
        answers_by_qid: dict[str, list[str]],
        *,
        duration_seconds: int | None = None,
    ) -> dict[str, Any]:
        detail = self.get_test_admin(test_id)
        result_items: list[QuizTestResultItem] = []
        details_json: list[dict[str, Any]] = []
        correct_count = 0

        for idx, q in enumerate(detail.questions):
            qid = q.id or f"q-{idx + 1}"
            valid_labels = {opt.label: order for order, opt in enumerate(q.options)}
            raw_selected = answers_by_qid.get(qid, [])
            selected_clean = sorted(
                {
                    item.strip().upper()
                    for item in raw_selected
                    if isinstance(item, str) and item.strip().upper() in valid_labels
                },
                key=lambda label: valid_labels[label],
            )
            correct_clean = sorted(
                {
                    ans.strip().upper()
                    for ans in q.correct_answers
                    if ans.strip().upper() in valid_labels
                },
                key=lambda label: valid_labels[label],
            )
            is_correct = bool(correct_clean) and selected_clean == correct_clean
            if is_correct:
                correct_count += 1

            result_items.append(
                QuizTestResultItem(
                    question_id=qid,
                    question=q.question,
                    domain=q.domain,
                    options=q.options,
                    selected=selected_clean,
                    correct_answers=correct_clean,
                    is_correct=is_correct,
                    explanation=q.explanation,
                )
            )
            details_json.append(
                {
                    "question_id": qid,
                    "question": q.question,
                    "domain": q.domain,
                    "selected": selected_clean,
                    "correct_answers": correct_clean,
                    "is_correct": is_correct,
                    "explanation": q.explanation,
                }
            )

        total = len(detail.questions)
        attempt_id = uuid4()
        with self._connection_pool().connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    insert into public.quiz_attempts (
                        id, user_id, test_id, test_title, domain,
                        total_questions, correct_count, duration_seconds, details
                    ) values (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        attempt_id,
                        user_id,
                        detail.id,
                        detail.title,
                        detail.title,
                        total,
                        correct_count,
                        duration_seconds,
                        Jsonb(details_json),
                    ),
                )

        return {
            "attempt_id": attempt_id,
            "test_id": detail.id,
            "test_title": detail.title,
            "total": total,
            "correct": correct_count,
            "score": attempt_score(correct_count, total),
            "duration_seconds": duration_seconds,
            "items": result_items,
        }
