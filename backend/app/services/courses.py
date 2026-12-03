from __future__ import annotations

from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.models.course_schemas import (
    CourseAdminDetail,
    CourseCreateRequest,
    CourseLearnerDetail,
    CourseLessonAdminItem,
    CourseLessonLearnerItem,
    CourseLessonUpsertRequest,
    CourseModuleAdminItem,
    CourseModuleCreateRequest,
    CourseModuleLearnerItem,
    CourseModuleUpdateRequest,
    CourseQuizSubmitRequest,
    CourseQuizSubmitResponse,
    CourseSectionAdminItem,
    CourseSectionCreateRequest,
    CourseSectionLearnerItem,
    CourseSectionUpdateRequest,
    CourseSummary,
    CourseUpdateRequest,
    LessonProgressResponse,
    LessonProgressUpdateRequest,
)
from app.models.quiz_schemas import (
    QuizTestQuestionAdmin,
    QuizTestResultItem,
    QuizTestTakeQuestion,
)
from app.services.quiz import QuizNotConfigured, attempt_score
from app.services.quiz_tests import _parse_questions, _serialize_questions
from app.services.sessions.pool import ConnectionPool, get_pool

REPO_ROOT = Path(__file__).resolve().parents[3]
COURSE_MEDIA_DIR = REPO_ROOT / "data" / "course_media"


class CourseError(RuntimeError):
    """Lỗi nghiệp vụ khóa học có mã lỗi và HTTP status."""

    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


def _has_media(lesson_row: dict[str, Any]) -> bool:
    if lesson_row.get("lesson_type") != "content":
        return False
    return (
        lesson_row.get("video_source") != "none" and bool(lesson_row.get("video_url"))
    ) or (
        lesson_row.get("audio_source") != "none" and bool(lesson_row.get("audio_url"))
    )


def _to_take_questions(questions: list[QuizTestQuestionAdmin]) -> list[QuizTestTakeQuestion]:
    return [
        QuizTestTakeQuestion(
            id=q.id or f"q-{idx + 1}",
            question=q.question,
            domain=q.domain,
            options=q.options,
            max_select=max(1, len(q.correct_answers)),
        )
        for idx, q in enumerate(questions)
    ]


class CourseService:
    """Quản lý khóa học Coursera 3 tầng (Module -> Phần -> Bài học) & tiến độ học viên."""

    def __init__(self, pool: ConnectionPool | None = None) -> None:
        self._pool = pool

    def _get_pool(self) -> ConnectionPool:
        if self._pool is not None:
            return self._pool
        try:
            self._pool = get_pool()
        except Exception as exc:
            raise QuizNotConfigured("Dịch vụ khóa học chưa sẵn sàng.") from exc
        return self._pool

    # -- Helper nạp cây dữ liệu thô ------------------------------------------

    def _fetch_course_tree_rows(
        self, conn: Any, course_id: UUID
    ) -> tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
        course = conn.execute(
            """
            SELECT id, title, description, thumbnail_url, is_published,
                   require_sequential, require_media_watch, min_watch_percent,
                   created_at, updated_at
            FROM public.courses
            WHERE id = %s
            """,
            (course_id,),
        ).fetchone()
        if course is None:
            raise CourseError(404, "course_not_found", "Không tìm thấy khóa học.")

        modules = conn.execute(
            """
            SELECT id, course_id, title, description, position, created_at, updated_at
            FROM public.course_modules
            WHERE course_id = %s
            ORDER BY position ASC, created_at ASC
            """,
            (course_id,),
        ).fetchall()

        sections = conn.execute(
            """
            SELECT s.id, s.module_id, s.title, s.description, s.position, s.created_at, s.updated_at
            FROM public.course_sections s
            JOIN public.course_modules m ON m.id = s.module_id
            WHERE m.course_id = %s
            ORDER BY m.position ASC, m.created_at ASC, s.position ASC, s.created_at ASC
            """,
            (course_id,),
        ).fetchall()

        lessons = conn.execute(
            """
            SELECT l.id, l.section_id, l.title, l.lesson_type, l.duration_label,
                   l.video_source, l.video_url, l.audio_source, l.audio_url,
                   l.content_markdown, l.quiz_questions, l.passing_score,
                   l.position, l.created_at, l.updated_at
            FROM public.course_lessons l
            JOIN public.course_sections s ON s.id = l.section_id
            JOIN public.course_modules m ON m.id = s.module_id
            WHERE m.course_id = %s
            ORDER BY m.position ASC, m.created_at ASC,
                     s.position ASC, s.created_at ASC,
                     l.position ASC, l.created_at ASC
            """,
            (course_id,),
        ).fetchall()

        return course, modules, sections, lessons

    def _fetch_progress_map(
        self, conn: Any, user_id: UUID, course_id: UUID
    ) -> dict[UUID, dict[str, Any]]:
        rows = conn.execute(
            """
            SELECT lesson_id, completed, watch_percent, quiz_score_percent, completed_at
            FROM public.course_lesson_progress
            WHERE user_id = %s AND course_id = %s
            """,
            (user_id, course_id),
        ).fetchall()
        return {row["lesson_id"]: row for row in rows}

    # -- API Học viên --------------------------------------------------------

    def list_courses(
        self,
        *,
        user_id: UUID | None = None,
        include_unpublished: bool = False,
    ) -> list[CourseSummary]:
        pool = self._get_pool()
        where_clause = "" if include_unpublished else "WHERE c.is_published = true"
        with pool.connection() as conn:
            conn.row_factory = dict_row
            courses = conn.execute(
                f"""
                SELECT c.id, c.title, c.description, c.thumbnail_url, c.is_published,
                       c.require_sequential, c.require_media_watch, c.min_watch_percent,
                       c.created_at, c.updated_at,
                       (SELECT count(*) FROM public.course_modules m WHERE m.course_id = c.id) AS module_count,
                       (SELECT count(*) FROM public.course_sections s
                        JOIN public.course_modules m ON m.id = s.module_id
                        WHERE m.course_id = c.id) AS section_count,
                       (SELECT count(*) FROM public.course_lessons l
                        JOIN public.course_sections s ON s.id = l.section_id
                        JOIN public.course_modules m ON m.id = s.module_id
                        WHERE m.course_id = c.id) AS lesson_count
                FROM public.courses c
                {where_clause}
                ORDER BY c.created_at DESC
                """
            ).fetchall()

            completed_map: dict[UUID, int] = {}
            if user_id is not None and courses:
                prog_rows = conn.execute(
                    """
                    SELECT course_id, count(*) AS completed_count
                    FROM public.course_lesson_progress
                    WHERE user_id = %s AND completed = true
                    GROUP BY course_id
                    """,
                    (user_id,),
                ).fetchall()
                completed_map = {r["course_id"]: int(r["completed_count"]) for r in prog_rows}

        result: list[CourseSummary] = []
        for row in courses:
            total_l = int(row["lesson_count"] or 0)
            done_l = min(total_l, completed_map.get(row["id"], 0))
            pct = round((done_l / total_l) * 100) if total_l > 0 else 0
            result.append(
                CourseSummary(
                    id=row["id"],
                    title=row["title"],
                    description=row.get("description"),
                    thumbnail_url=row.get("thumbnail_url"),
                    is_published=bool(row["is_published"]),
                    require_sequential=bool(row["require_sequential"]),
                    require_media_watch=bool(row["require_media_watch"]),
                    min_watch_percent=int(row["min_watch_percent"]),
                    module_count=int(row["module_count"] or 0),
                    section_count=int(row["section_count"] or 0),
                    lesson_count=total_l,
                    completed_lessons=done_l,
                    progress_percent=pct,
                    created_at=row["created_at"],
                    updated_at=row["updated_at"],
                )
            )
        return result

    def get_course_for_learner(
        self,
        course_id: UUID,
        user_id: UUID,
        *,
        allow_unpublished: bool = False,
    ) -> CourseLearnerDetail:
        pool = self._get_pool()
        with pool.connection() as conn:
            conn.row_factory = dict_row
            course, modules, sections, lessons = self._fetch_course_tree_rows(conn, course_id)
            if not course["is_published"] and not allow_unpublished:
                raise CourseError(404, "course_not_found", "Khóa học này chưa được công khai.")
            progress_map = self._fetch_progress_map(conn, user_id, course_id)

        require_seq = bool(course["require_sequential"])
        lessons_by_section: dict[UUID, list[CourseLessonLearnerItem]] = {}
        prev_completed = True
        completed_total = 0
        first_unfinished: UUID | None = None

        for lrow in lessons:
            lid = lrow["id"]
            prog = progress_map.get(lid)
            is_completed = bool(prog["completed"]) if prog else False
            watch_pct = int(prog["watch_percent"]) if prog else 0
            quiz_score = (
                float(prog["quiz_score_percent"])
                if prog and prog.get("quiz_score_percent") is not None
                else None
            )
            is_locked = require_seq and (not prev_completed)
            if is_completed:
                completed_total += 1
            elif first_unfinished is None and not is_locked:
                first_unfinished = lid

            parsed_q = _parse_questions(lrow.get("quiz_questions"))
            take_q = _to_take_questions(parsed_q) if not is_locked else []

            item = CourseLessonLearnerItem(
                id=lid,
                section_id=lrow["section_id"],
                title=lrow["title"],
                lesson_type=lrow["lesson_type"],
                duration_label=lrow.get("duration_label"),
                video_source=lrow["video_source"],
                video_url=None if is_locked else lrow.get("video_url"),
                audio_source=lrow["audio_source"],
                audio_url=None if is_locked else lrow.get("audio_url"),
                content_markdown=None if is_locked else lrow.get("content_markdown"),
                quiz_questions=take_q,
                quiz_question_count=len(parsed_q),
                passing_score=int(lrow["passing_score"]),
                position=int(lrow["position"]),
                is_locked=is_locked,
                completed=is_completed,
                watch_percent=watch_pct,
                quiz_score_percent=quiz_score,
            )
            lessons_by_section.setdefault(lrow["section_id"], []).append(item)
            prev_completed = is_completed

        if first_unfinished is None and lessons:
            first_unfinished = lessons[0]["id"]

        sections_by_module: dict[UUID, list[CourseSectionLearnerItem]] = {}
        for srow in sections:
            sections_by_module.setdefault(srow["module_id"], []).append(
                CourseSectionLearnerItem(
                    id=srow["id"],
                    module_id=srow["module_id"],
                    title=srow["title"],
                    description=srow.get("description"),
                    position=int(srow["position"]),
                    lessons=lessons_by_section.get(srow["id"], []),
                )
            )

        module_items = [
            CourseModuleLearnerItem(
                id=mrow["id"],
                course_id=mrow["course_id"],
                title=mrow["title"],
                description=mrow.get("description"),
                position=int(mrow["position"]),
                sections=sections_by_module.get(mrow["id"], []),
            )
            for mrow in modules
        ]

        total_l = len(lessons)
        pct = round((completed_total / total_l) * 100) if total_l > 0 else 0

        return CourseLearnerDetail(
            id=course["id"],
            title=course["title"],
            description=course.get("description"),
            thumbnail_url=course.get("thumbnail_url"),
            is_published=bool(course["is_published"]),
            require_sequential=require_seq,
            require_media_watch=bool(course["require_media_watch"]),
            min_watch_percent=int(course["min_watch_percent"]),
            module_count=len(modules),
            section_count=len(sections),
            lesson_count=total_l,
            completed_lessons=completed_total,
            progress_percent=pct,
            created_at=course["created_at"],
            updated_at=course["updated_at"],
            modules=module_items,
            first_unfinished_lesson_id=first_unfinished,
        )

    def update_lesson_progress(
        self,
        *,
        course_id: UUID,
        lesson_id: UUID,
        user_id: UUID,
        payload: LessonProgressUpdateRequest,
    ) -> LessonProgressResponse:
        pool = self._get_pool()
        with pool.connection() as conn:
            conn.row_factory = dict_row
            course, _modules, _sections, lessons = self._fetch_course_tree_rows(conn, course_id)
            progress_map = self._fetch_progress_map(conn, user_id, course_id)

            target_idx = next((i for i, row in enumerate(lessons) if row["id"] == lesson_id), None)
            if target_idx is None:
                raise CourseError(404, "lesson_not_found", "Không tìm thấy bài học trong khóa học.")

            target_row = lessons[target_idx]
            if course["require_sequential"] and target_idx > 0:
                prev_id = lessons[target_idx - 1]["id"]
                prev_prog = progress_map.get(prev_id)
                if not (prev_prog and prev_prog["completed"]):
                    raise CourseError(
                        403,
                        "lesson_locked",
                        "Bạn cần hoàn thành bài học liền trước để mở khóa bài học này.",
                    )

            existing = progress_map.get(lesson_id)
            old_watch = int(existing["watch_percent"]) if existing else 0
            old_completed = bool(existing["completed"]) if existing else False

            new_watch = max(old_watch, payload.watch_percent or 0)
            new_completed = old_completed

            if payload.completed is True:
                if target_row["lesson_type"] == "quiz":
                    raise CourseError(
                        400,
                        "quiz_submission_required",
                        "Bài kiểm tra trắc nghiệm cần nộp bài đạt điểm yêu cầu để hoàn thành.",
                    )
                min_pct = int(course["min_watch_percent"])
                if (
                    course["require_media_watch"]
                    and _has_media(target_row)
                    and new_watch < min_pct
                ):
                    raise CourseError(
                        400,
                        "media_watch_required",
                        f"Bạn cần xem/nghe tối thiểu {min_pct}% thời lượng bài giảng (hiện đạt {new_watch}%) trước khi đánh dấu hoàn thành.",
                    )
                new_completed = True

            conn.execute(
                """
                INSERT INTO public.course_lesson_progress (
                    user_id, course_id, lesson_id, completed, watch_percent, completed_at, updated_at
                )
                VALUES (
                    %s, %s, %s, %s, %s,
                    CASE WHEN %s THEN now() ELSE NULL END,
                    now()
                )
                ON CONFLICT (user_id, lesson_id) DO UPDATE SET
                    completed = (public.course_lesson_progress.completed OR EXCLUDED.completed),
                    watch_percent = GREATEST(public.course_lesson_progress.watch_percent, EXCLUDED.watch_percent),
                    completed_at = COALESCE(public.course_lesson_progress.completed_at, EXCLUDED.completed_at),
                    updated_at = now()
                """,
                (user_id, course_id, lesson_id, new_completed, new_watch, new_completed),
            )
            conn.commit()

            updated_map = self._fetch_progress_map(conn, user_id, course_id)

        total_l = len(lessons)
        done_l = sum(1 for row in lessons if updated_map.get(row["id"], {}).get("completed"))
        pct = round((done_l / total_l) * 100) if total_l > 0 else 0
        next_id = lessons[target_idx + 1]["id"] if target_idx + 1 < total_l else None

        return LessonProgressResponse(
            course_id=course_id,
            lesson_id=lesson_id,
            completed=new_completed,
            watch_percent=new_watch,
            course_completed_lessons=done_l,
            course_total_lessons=total_l,
            course_progress_percent=pct,
            next_lesson_id=next_id,
        )

    def submit_lesson_quiz(
        self,
        *,
        course_id: UUID,
        lesson_id: UUID,
        user_id: UUID,
        payload: CourseQuizSubmitRequest,
    ) -> CourseQuizSubmitResponse:
        pool = self._get_pool()
        with pool.connection() as conn:
            conn.row_factory = dict_row
            course, _modules, _sections, lessons = self._fetch_course_tree_rows(conn, course_id)
            progress_map = self._fetch_progress_map(conn, user_id, course_id)

            target_idx = next((i for i, row in enumerate(lessons) if row["id"] == lesson_id), None)
            if target_idx is None:
                raise CourseError(404, "lesson_not_found", "Không tìm thấy bài học trong khóa học.")

            target_row = lessons[target_idx]
            if target_row["lesson_type"] != "quiz":
                raise CourseError(400, "not_a_quiz_lesson", "Bài học này không phải bài kiểm tra trắc nghiệm.")

            if course["require_sequential"] and target_idx > 0:
                prev_id = lessons[target_idx - 1]["id"]
                if not progress_map.get(prev_id, {}).get("completed"):
                    raise CourseError(
                        403,
                        "lesson_locked",
                        "Bạn cần hoàn thành bài học liền trước để mở khóa bài kiểm tra này.",
                    )

            questions = _parse_questions(target_row.get("quiz_questions"))
            if not questions:
                raise CourseError(400, "empty_quiz", "Bài kiểm tra chưa có câu hỏi nào.")

            answer_map: dict[str, list[str]] = {}
            for ans in payload.answers:
                cleaned = list(dict.fromkeys(x.strip().upper() for x in ans.selected if x.strip()))
                answer_map[ans.question_id] = cleaned

            items: list[QuizTestResultItem] = []
            correct_count = 0
            for idx, q in enumerate(questions):
                qid = q.id or f"q-{idx + 1}"
                label_order = {opt.label: i for i, opt in enumerate(q.options)}
                selected = sorted(
                    [lbl for lbl in answer_map.get(qid, []) if lbl in label_order],
                    key=lambda item: label_order[item],
                )
                is_correct = selected == q.correct_answers
                if is_correct:
                    correct_count += 1
                items.append(
                    QuizTestResultItem(
                        question_id=qid,
                        question=q.question,
                        domain=q.domain,
                        options=q.options,
                        selected=selected,
                        correct_answers=q.correct_answers,
                        is_correct=is_correct,
                        explanation=q.explanation,
                    )
                )

            total = len(questions)
            score_pct = round(attempt_score(correct_count, total) * 100.0, 2)
            passing_score = int(target_row["passing_score"])
            passed = score_pct >= passing_score
            existing_completed = bool(progress_map.get(lesson_id, {}).get("completed"))
            final_completed = existing_completed or passed

            conn.execute(
                """
                INSERT INTO public.course_lesson_progress (
                    user_id, course_id, lesson_id, completed, watch_percent,
                    quiz_score_percent, quiz_answers, completed_at, updated_at
                )
                VALUES (
                    %s, %s, %s, %s, 100, %s, %s,
                    CASE WHEN %s THEN now() ELSE NULL END,
                    now()
                )
                ON CONFLICT (user_id, lesson_id) DO UPDATE SET
                    completed = (public.course_lesson_progress.completed OR EXCLUDED.completed),
                    watch_percent = 100,
                    quiz_score_percent = GREATEST(
                        COALESCE(public.course_lesson_progress.quiz_score_percent, 0),
                        EXCLUDED.quiz_score_percent
                    ),
                    quiz_answers = EXCLUDED.quiz_answers,
                    completed_at = COALESCE(public.course_lesson_progress.completed_at, EXCLUDED.completed_at),
                    updated_at = now()
                """,
                (
                    user_id,
                    course_id,
                    lesson_id,
                    final_completed,
                    score_pct,
                    Jsonb(answer_map),
                    final_completed,
                ),
            )
            conn.commit()
            updated_map = self._fetch_progress_map(conn, user_id, course_id)

        total_l = len(lessons)
        done_l = sum(1 for row in lessons if updated_map.get(row["id"], {}).get("completed"))
        pct = round((done_l / total_l) * 100) if total_l > 0 else 0
        next_id = lessons[target_idx + 1]["id"] if target_idx + 1 < total_l else None

        return CourseQuizSubmitResponse(
            course_id=course_id,
            lesson_id=lesson_id,
            total=total,
            correct=correct_count,
            score=score_pct,
            passing_score=passing_score,
            passed=passed,
            completed=final_completed,
            items=items,
            course_completed_lessons=done_l,
            course_total_lessons=total_l,
            course_progress_percent=pct,
            next_lesson_id=next_id,
        )

    # -- API Quản trị viên (Admin) -------------------------------------------

    def get_course_admin(self, course_id: UUID) -> CourseAdminDetail:
        pool = self._get_pool()
        with pool.connection() as conn:
            conn.row_factory = dict_row
            course, modules, sections, lessons = self._fetch_course_tree_rows(conn, course_id)

        lessons_by_sec: dict[UUID, list[CourseLessonAdminItem]] = {}
        for lrow in lessons:
            lessons_by_sec.setdefault(lrow["section_id"], []).append(
                CourseLessonAdminItem(
                    id=lrow["id"],
                    section_id=lrow["section_id"],
                    title=lrow["title"],
                    lesson_type=lrow["lesson_type"],
                    duration_label=lrow.get("duration_label"),
                    video_source=lrow["video_source"],
                    video_url=lrow.get("video_url"),
                    audio_source=lrow["audio_source"],
                    audio_url=lrow.get("audio_url"),
                    content_markdown=lrow.get("content_markdown"),
                    quiz_questions=_parse_questions(lrow.get("quiz_questions")),
                    passing_score=int(lrow["passing_score"]),
                    position=int(lrow["position"]),
                    created_at=lrow["created_at"],
                    updated_at=lrow["updated_at"],
                )
            )

        secs_by_mod: dict[UUID, list[CourseSectionAdminItem]] = {}
        for srow in sections:
            secs_by_mod.setdefault(srow["module_id"], []).append(
                CourseSectionAdminItem(
                    id=srow["id"],
                    module_id=srow["module_id"],
                    title=srow["title"],
                    description=srow.get("description"),
                    position=int(srow["position"]),
                    lessons=lessons_by_sec.get(srow["id"], []),
                )
            )

        mod_items = [
            CourseModuleAdminItem(
                id=mrow["id"],
                course_id=mrow["course_id"],
                title=mrow["title"],
                description=mrow.get("description"),
                position=int(mrow["position"]),
                sections=secs_by_mod.get(mrow["id"], []),
            )
            for mrow in modules
        ]

        return CourseAdminDetail(
            id=course["id"],
            title=course["title"],
            description=course.get("description"),
            thumbnail_url=course.get("thumbnail_url"),
            is_published=bool(course["is_published"]),
            require_sequential=bool(course["require_sequential"]),
            require_media_watch=bool(course["require_media_watch"]),
            min_watch_percent=int(course["min_watch_percent"]),
            module_count=len(modules),
            section_count=len(sections),
            lesson_count=len(lessons),
            created_at=course["created_at"],
            updated_at=course["updated_at"],
            modules=mod_items,
        )

    def create_course(self, payload: CourseCreateRequest, created_by: UUID) -> CourseAdminDetail:
        pool = self._get_pool()
        with pool.connection() as conn:
            conn.row_factory = dict_row
            row = conn.execute(
                """
                INSERT INTO public.courses (
                    title, description, thumbnail_url, is_published,
                    require_sequential, require_media_watch, min_watch_percent, created_by
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING id
                """,
                (
                    payload.title.strip(),
                    payload.description.strip() if payload.description else None,
                    payload.thumbnail_url.strip() if payload.thumbnail_url else None,
                    payload.is_published,
                    payload.require_sequential,
                    payload.require_media_watch,
                    payload.min_watch_percent,
                    created_by,
                ),
            ).fetchone()
            conn.commit()
        assert row is not None
        return self.get_course_admin(row["id"])

    def update_course(self, course_id: UUID, payload: CourseUpdateRequest) -> CourseAdminDetail:
        pool = self._get_pool()
        updates = payload.model_dump(exclude_unset=True)
        with pool.connection() as conn:
            conn.row_factory = dict_row
            existing = conn.execute(
                "SELECT * FROM public.courses WHERE id = %s", (course_id,)
            ).fetchone()
            if existing is None:
                raise CourseError(404, "course_not_found", "Không tìm thấy khóa học.")

            title = (
                updates["title"].strip()
                if "title" in updates and updates["title"] is not None
                else existing["title"]
            )
            description = (
                (updates["description"].strip() or None)
                if "description" in updates and updates["description"] is not None
                else (None if "description" in updates else existing["description"])
            )
            thumbnail_url = (
                (updates["thumbnail_url"].strip() or None)
                if "thumbnail_url" in updates and updates["thumbnail_url"] is not None
                else (None if "thumbnail_url" in updates else existing["thumbnail_url"])
            )
            is_published = updates.get("is_published", existing["is_published"])
            require_sequential = updates.get("require_sequential", existing["require_sequential"])
            require_media_watch = updates.get("require_media_watch", existing["require_media_watch"])
            min_watch_percent = updates.get("min_watch_percent", existing["min_watch_percent"])

            conn.execute(
                """
                UPDATE public.courses
                SET title = %s,
                    description = %s,
                    thumbnail_url = %s,
                    is_published = %s,
                    require_sequential = %s,
                    require_media_watch = %s,
                    min_watch_percent = %s,
                    updated_at = now()
                WHERE id = %s
                """,
                (
                    title,
                    description,
                    thumbnail_url,
                    is_published,
                    require_sequential,
                    require_media_watch,
                    min_watch_percent,
                    course_id,
                ),
            )
            conn.commit()
        return self.get_course_admin(course_id)

    def delete_course(self, course_id: UUID) -> None:
        pool = self._get_pool()
        with pool.connection() as conn:
            cur = conn.execute("DELETE FROM public.courses WHERE id = %s", (course_id,))
            conn.commit()
            if cur.rowcount == 0:
                raise CourseError(404, "course_not_found", "Không tìm thấy khóa học để xóa.")

    # -- Module CRUD ---------------------------------------------------------

    def create_module(self, course_id: UUID, payload: CourseModuleCreateRequest) -> CourseAdminDetail:
        pool = self._get_pool()
        with pool.connection() as conn:
            conn.row_factory = dict_row
            exists = conn.execute(
                "SELECT id FROM public.courses WHERE id = %s", (course_id,)
            ).fetchone()
            if exists is None:
                raise CourseError(404, "course_not_found", "Không tìm thấy khóa học.")

            pos = payload.position
            if pos is None:
                max_row = conn.execute(
                    "SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM public.course_modules WHERE course_id = %s",
                    (course_id,),
                ).fetchone()
                pos = int(max_row["next_pos"]) if max_row else 0

            mod_row = conn.execute(
                """
                INSERT INTO public.course_modules (course_id, title, description, position)
                VALUES (%s, %s, %s, %s)
                RETURNING id
                """,
                (
                    course_id,
                    payload.title.strip(),
                    payload.description.strip() if payload.description else None,
                    pos,
                ),
            ).fetchone()
            assert mod_row is not None
            # Tự động tạo sẵn Phần 1 mặc định để Admin có thể thêm bài học ngay
            conn.execute(
                """
                INSERT INTO public.course_sections (module_id, title, position)
                VALUES (%s, %s, 0)
                """,
                (mod_row["id"], "Phần 1: Nội dung chính"),
            )
            conn.execute("UPDATE public.courses SET updated_at = now() WHERE id = %s", (course_id,))
            conn.commit()
        return self.get_course_admin(course_id)

    def update_module(self, module_id: UUID, payload: CourseModuleUpdateRequest) -> CourseAdminDetail:
        pool = self._get_pool()
        updates = payload.model_dump(exclude_unset=True)
        with pool.connection() as conn:
            conn.row_factory = dict_row
            existing = conn.execute(
                "SELECT * FROM public.course_modules WHERE id = %s", (module_id,)
            ).fetchone()
            if existing is None:
                raise CourseError(404, "module_not_found", "Không tìm thấy Module.")

            title = (
                updates["title"].strip()
                if "title" in updates and updates["title"] is not None
                else existing["title"]
            )
            description = (
                (updates["description"].strip() or None)
                if "description" in updates and updates["description"] is not None
                else (None if "description" in updates else existing["description"])
            )
            pos = updates.get("position", existing["position"])
            conn.execute(
                """
                UPDATE public.course_modules
                SET title = %s, description = %s, position = %s, updated_at = now()
                WHERE id = %s
                """,
                (title, description, pos, module_id),
            )
            conn.execute(
                "UPDATE public.courses SET updated_at = now() WHERE id = %s",
                (existing["course_id"],),
            )
            conn.commit()
        return self.get_course_admin(existing["course_id"])

    def delete_module(self, module_id: UUID) -> CourseAdminDetail:
        pool = self._get_pool()
        with pool.connection() as conn:
            conn.row_factory = dict_row
            existing = conn.execute(
                "SELECT course_id FROM public.course_modules WHERE id = %s", (module_id,)
            ).fetchone()
            if existing is None:
                raise CourseError(404, "module_not_found", "Không tìm thấy Module để xóa.")
            conn.execute("DELETE FROM public.course_modules WHERE id = %s", (module_id,))
            conn.execute(
                "UPDATE public.courses SET updated_at = now() WHERE id = %s",
                (existing["course_id"],),
            )
            conn.commit()
        return self.get_course_admin(existing["course_id"])

    # -- Section (Phần có đề mục) CRUD ---------------------------------------

    def create_section(
        self, module_id: UUID, payload: CourseSectionCreateRequest
    ) -> CourseAdminDetail:
        pool = self._get_pool()
        with pool.connection() as conn:
            conn.row_factory = dict_row
            mod = conn.execute(
                "SELECT id, course_id FROM public.course_modules WHERE id = %s", (module_id,)
            ).fetchone()
            if mod is None:
                raise CourseError(404, "module_not_found", "Không tìm thấy Module.")

            pos = payload.position
            if pos is None:
                max_row = conn.execute(
                    "SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM public.course_sections WHERE module_id = %s",
                    (module_id,),
                ).fetchone()
                pos = int(max_row["next_pos"]) if max_row else 0

            conn.execute(
                """
                INSERT INTO public.course_sections (module_id, title, description, position)
                VALUES (%s, %s, %s, %s)
                """,
                (
                    module_id,
                    payload.title.strip(),
                    payload.description.strip() if payload.description else None,
                    pos,
                ),
            )
            conn.execute(
                "UPDATE public.courses SET updated_at = now() WHERE id = %s",
                (mod["course_id"],),
            )
            conn.commit()
        return self.get_course_admin(mod["course_id"])

    def update_section(
        self, section_id: UUID, payload: CourseSectionUpdateRequest
    ) -> CourseAdminDetail:
        pool = self._get_pool()
        updates = payload.model_dump(exclude_unset=True)
        with pool.connection() as conn:
            conn.row_factory = dict_row
            sec = conn.execute(
                """
                SELECT s.*, m.course_id
                FROM public.course_sections s
                JOIN public.course_modules m ON m.id = s.module_id
                WHERE s.id = %s
                """,
                (section_id,),
            ).fetchone()
            if sec is None:
                raise CourseError(404, "section_not_found", "Không tìm thấy Phần học.")

            title = (
                updates["title"].strip()
                if "title" in updates and updates["title"] is not None
                else sec["title"]
            )
            description = (
                (updates["description"].strip() or None)
                if "description" in updates and updates["description"] is not None
                else (None if "description" in updates else sec["description"])
            )
            pos = updates.get("position", sec["position"])
            conn.execute(
                """
                UPDATE public.course_sections
                SET title = %s, description = %s, position = %s, updated_at = now()
                WHERE id = %s
                """,
                (title, description, pos, section_id),
            )
            conn.execute(
                "UPDATE public.courses SET updated_at = now() WHERE id = %s",
                (sec["course_id"],),
            )
            conn.commit()
        return self.get_course_admin(sec["course_id"])

    def delete_section(self, section_id: UUID) -> CourseAdminDetail:
        pool = self._get_pool()
        with pool.connection() as conn:
            conn.row_factory = dict_row
            sec = conn.execute(
                """
                SELECT s.id, m.course_id
                FROM public.course_sections s
                JOIN public.course_modules m ON m.id = s.module_id
                WHERE s.id = %s
                """,
                (section_id,),
            ).fetchone()
            if sec is None:
                raise CourseError(404, "section_not_found", "Không tìm thấy Phần học để xóa.")
            conn.execute("DELETE FROM public.course_sections WHERE id = %s", (section_id,))
            conn.execute(
                "UPDATE public.courses SET updated_at = now() WHERE id = %s",
                (sec["course_id"],),
            )
            conn.commit()
        return self.get_course_admin(sec["course_id"])

    # -- Lesson CRUD ---------------------------------------------------------

    def create_lesson(
        self, section_id: UUID, payload: CourseLessonUpsertRequest
    ) -> CourseAdminDetail:
        pool = self._get_pool()
        serialized_q = _serialize_questions(payload.quiz_questions)
        with pool.connection() as conn:
            conn.row_factory = dict_row
            sec = conn.execute(
                """
                SELECT s.id, m.course_id
                FROM public.course_sections s
                JOIN public.course_modules m ON m.id = s.module_id
                WHERE s.id = %s
                """,
                (section_id,),
            ).fetchone()
            if sec is None:
                raise CourseError(404, "section_not_found", "Không tìm thấy Phần học.")

            pos = payload.position
            if pos is None:
                max_row = conn.execute(
                    "SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM public.course_lessons WHERE section_id = %s",
                    (section_id,),
                ).fetchone()
                pos = int(max_row["next_pos"]) if max_row else 0

            conn.execute(
                """
                INSERT INTO public.course_lessons (
                    section_id, title, lesson_type, duration_label,
                    video_source, video_url, audio_source, audio_url,
                    content_markdown, quiz_questions, passing_score, position
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    section_id,
                    payload.title.strip(),
                    payload.lesson_type,
                    payload.duration_label.strip() if payload.duration_label else None,
                    payload.video_source,
                    payload.video_url.strip() if payload.video_url else None,
                    payload.audio_source,
                    payload.audio_url.strip() if payload.audio_url else None,
                    payload.content_markdown,
                    Jsonb(serialized_q),
                    payload.passing_score,
                    pos,
                ),
            )
            conn.execute(
                "UPDATE public.courses SET updated_at = now() WHERE id = %s",
                (sec["course_id"],),
            )
            conn.commit()
        return self.get_course_admin(sec["course_id"])

    def update_lesson(
        self, lesson_id: UUID, payload: CourseLessonUpsertRequest
    ) -> CourseAdminDetail:
        pool = self._get_pool()
        serialized_q = _serialize_questions(payload.quiz_questions)
        with pool.connection() as conn:
            conn.row_factory = dict_row
            existing = conn.execute(
                """
                SELECT l.id, l.position, m.course_id
                FROM public.course_lessons l
                JOIN public.course_sections s ON s.id = l.section_id
                JOIN public.course_modules m ON m.id = s.module_id
                WHERE l.id = %s
                """,
                (lesson_id,),
            ).fetchone()
            if existing is None:
                raise CourseError(404, "lesson_not_found", "Không tìm thấy bài học.")

            pos = payload.position if payload.position is not None else int(existing["position"])
            conn.execute(
                """
                UPDATE public.course_lessons
                SET title = %s,
                    lesson_type = %s,
                    duration_label = %s,
                    video_source = %s,
                    video_url = %s,
                    audio_source = %s,
                    audio_url = %s,
                    content_markdown = %s,
                    quiz_questions = %s,
                    passing_score = %s,
                    position = %s,
                    updated_at = now()
                WHERE id = %s
                """,
                (
                    payload.title.strip(),
                    payload.lesson_type,
                    payload.duration_label.strip() if payload.duration_label else None,
                    payload.video_source,
                    payload.video_url.strip() if payload.video_url else None,
                    payload.audio_source,
                    payload.audio_url.strip() if payload.audio_url else None,
                    payload.content_markdown,
                    Jsonb(serialized_q),
                    payload.passing_score,
                    pos,
                    lesson_id,
                ),
            )
            conn.execute(
                "UPDATE public.courses SET updated_at = now() WHERE id = %s",
                (existing["course_id"],),
            )
            conn.commit()
        return self.get_course_admin(existing["course_id"])

    def delete_lesson(self, lesson_id: UUID) -> CourseAdminDetail:
        pool = self._get_pool()
        with pool.connection() as conn:
            conn.row_factory = dict_row
            existing = conn.execute(
                """
                SELECT l.id, m.course_id
                FROM public.course_lessons l
                JOIN public.course_sections s ON s.id = l.section_id
                JOIN public.course_modules m ON m.id = s.module_id
                WHERE l.id = %s
                """,
                (lesson_id,),
            ).fetchone()
            if existing is None:
                raise CourseError(404, "lesson_not_found", "Không tìm thấy bài học để xóa.")
            conn.execute("DELETE FROM public.course_lessons WHERE id = %s", (lesson_id,))
            conn.execute(
                "UPDATE public.courses SET updated_at = now() WHERE id = %s",
                (existing["course_id"],),
            )
            conn.commit()
        return self.get_course_admin(existing["course_id"])

    # -- Upload & Resolve Media Files ----------------------------------------

    @staticmethod
    def save_uploaded_media(
        filename: str, content: bytes
    ) -> tuple[str, str, int]:
        ext = Path(filename or "").suffix.lower()
        video_exts = {".mp4", ".webm", ".mov", ".m4v", ".ogv"}
        audio_exts = {".mp3", ".wav", ".m4a", ".ogg", ".aac", ".flac"}
        image_exts = {".png", ".jpg", ".jpeg", ".webp", ".gif"}

        if ext in video_exts:
            kind = "video"
        elif ext in audio_exts:
            kind = "audio"
        elif ext in image_exts:
            kind = "image"
        else:
            raise CourseError(
                400,
                "unsupported_media_type",
                "Định dạng tệp chưa được hỗ trợ. Hỗ trợ Video (MP4/WebM/MOV), Âm thanh (MP3/WAV/M4A/OGG) hoặc Ảnh (PNG/JPG/WebP).",
            )

        max_bytes = 200 * 1024 * 1024  # 200 MB
        if len(content) == 0:
            raise CourseError(400, "empty_file", "Tệp tải lên bị rỗng.")
        if len(content) > max_bytes:
            raise CourseError(413, "file_too_large", "Tệp vượt quá giới hạn tối đa 200 MB.")

        COURSE_MEDIA_DIR.mkdir(parents=True, exist_ok=True)
        stored_name = f"{kind}_{uuid4().hex}{ext}"
        dest = COURSE_MEDIA_DIR / stored_name
        dest.write_bytes(content)
        return stored_name, kind, len(content)

    @staticmethod
    def resolve_media_file(filename: str) -> Path:
        safe_name = Path(filename).name
        if safe_name != filename or ".." in filename or "/" in filename or "\\" in filename:
            raise CourseError(400, "invalid_filename", "Tên tệp không hợp lệ.")
        path = COURSE_MEDIA_DIR / safe_name
        if not path.is_file():
            raise CourseError(404, "media_not_found", "Không tìm thấy tệp media.")
        return path
