from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, model_validator

from app.models.quiz_schemas import (
    QuizTestAnswerInput,
    QuizTestQuestionAdmin,
    QuizTestResultItem,
    QuizTestTakeQuestion,
)

LessonType = Literal["content", "quiz"]
MediaSourceType = Literal["none", "upload", "url"]


# -- Khóa học: Create / Update -----------------------------------------------


class CourseCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=300)
    description: str | None = Field(default=None, max_length=4000)
    thumbnail_url: str | None = Field(default=None, max_length=2000)
    is_published: bool = True
    require_sequential: bool = True
    require_media_watch: bool = True
    min_watch_percent: int = Field(default=80, ge=1, le=100)


class CourseUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    description: str | None = Field(default=None, max_length=4000)
    thumbnail_url: str | None = Field(default=None, max_length=2000)
    is_published: bool | None = None
    require_sequential: bool | None = None
    require_media_watch: bool | None = None
    min_watch_percent: int | None = Field(default=None, ge=1, le=100)


# -- Module & Phần (Section) -------------------------------------------------


class CourseModuleCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=300)
    description: str | None = Field(default=None, max_length=2000)
    position: int | None = Field(default=None, ge=0, le=10_000)


class CourseModuleUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    description: str | None = Field(default=None, max_length=2000)
    position: int | None = Field(default=None, ge=0, le=10_000)


class CourseSectionCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=300)
    description: str | None = Field(default=None, max_length=2000)
    position: int | None = Field(default=None, ge=0, le=10_000)


class CourseSectionUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    description: str | None = Field(default=None, max_length=2000)
    position: int | None = Field(default=None, ge=0, le=10_000)


# -- Bài học (Lesson) --------------------------------------------------------


class CourseLessonUpsertRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=300)
    lesson_type: LessonType = "content"
    duration_label: str | None = Field(default=None, max_length=100)
    video_source: MediaSourceType = "none"
    video_url: str | None = Field(default=None, max_length=2000)
    audio_source: MediaSourceType = "none"
    audio_url: str | None = Field(default=None, max_length=2000)
    content_markdown: str | None = Field(default=None, max_length=100_000)
    quiz_questions: list[QuizTestQuestionAdmin] = Field(default_factory=list, max_length=150)
    passing_score: int = Field(default=70, ge=1, le=100)
    position: int | None = Field(default=None, ge=0, le=10_000)

    @model_validator(mode="after")
    def _validate_lesson(self) -> CourseLessonUpsertRequest:
        if self.lesson_type == "quiz":
            if not self.quiz_questions:
                raise ValueError("Bài học dạng trắc nghiệm cần có ít nhất 1 câu hỏi.")
            self.video_source = "none"
            self.video_url = None
            self.audio_source = "none"
            self.audio_url = None
        else:
            if self.video_source != "none" and not (self.video_url or "").strip():
                raise ValueError("Vui lòng tải lên tệp Video hoặc nhập đường dẫn Video.")
            if self.audio_source != "none" and not (self.audio_url or "").strip():
                raise ValueError("Vui lòng tải lên tệp Âm thanh hoặc nhập đường dẫn Âm thanh.")
            if self.video_source == "none":
                self.video_url = None
            if self.audio_source == "none":
                self.audio_url = None
        return self


# -- Phản hồi phía Quản trị viên (Admin) -------------------------------------


class CourseSummary(BaseModel):
    id: UUID
    title: str
    description: str | None
    thumbnail_url: str | None
    is_published: bool
    require_sequential: bool
    require_media_watch: bool
    min_watch_percent: int
    module_count: int = 0
    section_count: int = 0
    lesson_count: int = 0
    completed_lessons: int = 0
    progress_percent: int = 0
    created_at: datetime
    updated_at: datetime


class CourseListResponse(BaseModel):
    items: list[CourseSummary]
    total: int


class CourseLessonAdminItem(BaseModel):
    id: UUID
    section_id: UUID
    title: str
    lesson_type: LessonType
    duration_label: str | None
    video_source: MediaSourceType
    video_url: str | None
    audio_source: MediaSourceType
    audio_url: str | None
    content_markdown: str | None
    quiz_questions: list[QuizTestQuestionAdmin]
    passing_score: int
    position: int
    created_at: datetime
    updated_at: datetime


class CourseSectionAdminItem(BaseModel):
    id: UUID
    module_id: UUID
    title: str
    description: str | None
    position: int
    lessons: list[CourseLessonAdminItem]


class CourseModuleAdminItem(BaseModel):
    id: UUID
    course_id: UUID
    title: str
    description: str | None
    position: int
    sections: list[CourseSectionAdminItem]


class CourseAdminDetail(CourseSummary):
    modules: list[CourseModuleAdminItem]


class CourseMediaUploadResponse(BaseModel):
    url: str
    filename: str
    media_kind: Literal["video", "audio", "image"]
    size_bytes: int


# -- Phản hồi phía Học viên (Learner) ----------------------------------------


class CourseLessonLearnerItem(BaseModel):
    id: UUID
    section_id: UUID
    title: str
    lesson_type: LessonType
    duration_label: str | None
    video_source: MediaSourceType
    video_url: str | None
    audio_source: MediaSourceType
    audio_url: str | None
    content_markdown: str | None
    quiz_questions: list[QuizTestTakeQuestion]
    quiz_question_count: int
    passing_score: int
    position: int
    is_locked: bool
    completed: bool
    watch_percent: int
    quiz_score_percent: float | None = None


class CourseSectionLearnerItem(BaseModel):
    id: UUID
    module_id: UUID
    title: str
    description: str | None
    position: int
    lessons: list[CourseLessonLearnerItem]


class CourseModuleLearnerItem(BaseModel):
    id: UUID
    course_id: UUID
    title: str
    description: str | None
    position: int
    sections: list[CourseSectionLearnerItem]


class CourseLearnerDetail(CourseSummary):
    modules: list[CourseModuleLearnerItem]
    first_unfinished_lesson_id: UUID | None = None


class LessonProgressUpdateRequest(BaseModel):
    watch_percent: int | None = Field(default=None, ge=0, le=100)
    completed: bool | None = None


class LessonProgressResponse(BaseModel):
    course_id: UUID
    lesson_id: UUID
    completed: bool
    watch_percent: int
    course_completed_lessons: int
    course_total_lessons: int
    course_progress_percent: int
    next_lesson_id: UUID | None = None


class CourseQuizSubmitRequest(BaseModel):
    answers: list[QuizTestAnswerInput] = Field(default_factory=list, max_length=150)


class CourseQuizSubmitResponse(BaseModel):
    course_id: UUID
    lesson_id: UUID
    total: int
    correct: int
    score: float
    passing_score: int
    passed: bool
    completed: bool
    items: list[QuizTestResultItem]
    course_completed_lessons: int
    course_total_lessons: int
    course_progress_percent: int
    next_lesson_id: UUID | None = None
