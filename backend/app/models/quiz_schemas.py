from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

OPTION_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"


class QuizDomain(BaseModel):
    code: str
    label: str
    count: int


class QuizDomainsResponse(BaseModel):
    items: list[QuizDomain]
    total: int


class QuizQuestionOption(BaseModel):
    label: str = Field(..., min_length=1, max_length=8)
    text: str = Field(..., min_length=1, max_length=4000)


class QuizQuestion(BaseModel):
    id: UUID
    question: str
    domain: str | None
    options: list[QuizQuestionOption]


class QuizQuestionsRequest(BaseModel):
    domain: str | None = None
    count: int = Field(default=5, ge=1, le=20)


class QuizQuestionsResponse(BaseModel):
    items: list[QuizQuestion]


class QuizAnswer(BaseModel):
    question_id: UUID
    selected: str | None = Field(default=None, max_length=2000)


class QuizSubmitRequest(BaseModel):
    answers: list[QuizAnswer] = Field(min_length=1, max_length=20)
    domain: str | None = None
    duration_seconds: int | None = Field(default=None, ge=0, le=86_400)

    @field_validator("answers")
    @classmethod
    def _unique_questions(cls, value: list[QuizAnswer]) -> list[QuizAnswer]:
        seen: set[UUID] = set()
        for answer in value:
            if answer.question_id in seen:
                raise ValueError("Mỗi câu hỏi chỉ được trả lời một lần")
            seen.add(answer.question_id)
        return value


class QuizResultItem(BaseModel):
    question_id: UUID
    question: str
    domain: str | None
    selected: str | None
    correct_answer: str
    is_correct: bool
    explanation: str | None
    source: str | None


class QuizSubmitResponse(BaseModel):
    attempt_id: UUID
    domain: str | None
    total: int
    correct: int
    score: float
    items: list[QuizResultItem]


class QuizAttemptSummary(BaseModel):
    id: UUID
    domain: str | None
    test_id: UUID | None = None
    test_title: str | None = None
    duration_seconds: int | None = None
    total: int
    correct: int
    score: float
    created_at: datetime


class QuizAttemptsResponse(BaseModel):
    items: list[QuizAttemptSummary]
    total: int


class DeleteQuizAttemptsResponse(BaseModel):
    deleted: int


# -- Bài test do Admin quản lý (Giai đoạn 6) ---------------------------------


def normalize_options_payload(raw_options: Any) -> list[dict[str, str]]:
    """Chuẩn hóa danh sách đáp án A, B, C, D, E... từ nhiều định dạng JSON khác nhau."""
    if isinstance(raw_options, dict):
        items: list[dict[str, str]] = []
        for idx, (key, val) in enumerate(raw_options.items()):
            text = str(val or "").strip()
            if not text:
                continue
            label = str(key or "").strip().upper() or OPTION_ALPHABET[idx]
            items.append({"label": label, "text": text})
        return items

    if isinstance(raw_options, list):
        items = []
        for idx, entry in enumerate(raw_options):
            default_label = (
                OPTION_ALPHABET[idx] if idx < len(OPTION_ALPHABET) else f"OPT{idx + 1}"
            )
            if isinstance(entry, str):
                text = entry.strip()
                if text:
                    items.append({"label": default_label, "text": text})
            elif isinstance(entry, dict):
                text = str(entry.get("text") or entry.get("content") or "").strip()
                raw_label = str(entry.get("label") or entry.get("key") or "").strip().upper()
                label = raw_label or default_label
                if text:
                    items.append({"label": label, "text": text})
        return items

    return []


def normalize_correct_answers_payload(raw_correct: Any) -> list[str]:
    """Chuẩn hóa danh sách đáp án đúng (hỗ trợ 1 hoặc nhiều đáp án như ['A', 'C'] hoặc 'A, C')."""
    if isinstance(raw_correct, str):
        parts = [
            part.strip().upper()
            for part in raw_correct.replace(";", ",").replace("|", ",").split(",")
            if part.strip()
        ]
        return list(dict.fromkeys(parts))
    if isinstance(raw_correct, list):
        parts = []
        for item in raw_correct:
            text = str(item or "").strip().upper()
            if text:
                parts.append(text)
        return list(dict.fromkeys(parts))
    return []


class QuizTestQuestionAdmin(BaseModel):
    id: str | None = None
    question: str = Field(..., min_length=1, max_length=8000)
    domain: str | None = Field(default=None, max_length=120)
    options: list[QuizQuestionOption] = Field(..., min_length=2, max_length=15)
    correct_answers: list[str] = Field(..., min_length=1, max_length=15)
    explanation: str | None = Field(default=None, max_length=8000)

    @model_validator(mode="before")
    @classmethod
    def _coerce_flexible_json(cls, data: Any) -> Any:
        if not isinstance(data, dict):
            return data
        copied = dict(data)
        if "options" in copied:
            copied["options"] = normalize_options_payload(copied["options"])
        raw_correct = copied.get("correct_answers")
        if raw_correct is None:
            raw_correct = copied.get("correct_answer") or copied.get("answer")
        if raw_correct is not None:
            copied["correct_answers"] = normalize_correct_answers_payload(raw_correct)
        return copied

    @model_validator(mode="after")
    def _validate_labels_and_answers(self) -> QuizTestQuestionAdmin:
        seen_labels: set[str] = set()
        normalized_options: list[QuizQuestionOption] = []
        for idx, opt in enumerate(self.options):
            label = opt.label.strip().upper() or (
                OPTION_ALPHABET[idx] if idx < len(OPTION_ALPHABET) else f"OPT{idx + 1}"
            )
            if label in seen_labels:
                raise ValueError(f"Trùng nhãn đáp án '{label}' trong cùng một câu hỏi")
            seen_labels.add(label)
            normalized_options.append(QuizQuestionOption(label=label, text=opt.text.strip()))
        self.options = normalized_options

        normalized_correct = list(
            dict.fromkeys(ans.strip().upper() for ans in self.correct_answers if ans.strip())
        )
        if not normalized_correct:
            raise ValueError("Mỗi câu hỏi phải có ít nhất 1 đáp án đúng")
        invalid = [ans for ans in normalized_correct if ans not in seen_labels]
        if invalid:
            raise ValueError(
                f"Đáp án đúng {invalid} không nằm trong danh sách phương án {sorted(seen_labels)}"
            )
        label_order = {opt.label: idx for idx, opt in enumerate(self.options)}
        self.correct_answers = sorted(normalized_correct, key=lambda item: label_order[item])
        return self


class QuizTestUpsertRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=300)
    description: str | None = Field(default=None, max_length=2000)
    duration_minutes: int = Field(default=30, ge=1, le=600)
    questions: list[QuizTestQuestionAdmin] = Field(..., min_length=1, max_length=200)


class QuizTestSummary(BaseModel):
    id: UUID
    title: str
    description: str | None
    duration_minutes: int
    question_count: int
    multi_answer_count: int
    created_at: datetime
    updated_at: datetime


class QuizTestListResponse(BaseModel):
    items: list[QuizTestSummary]
    total: int


class QuizTestAdminDetail(QuizTestSummary):
    questions: list[QuizTestQuestionAdmin]


class QuizTestImportResponse(BaseModel):
    imported: int
    items: list[QuizTestSummary]


class QuizTestTakeQuestion(BaseModel):
    id: str
    question: str
    domain: str | None
    options: list[QuizQuestionOption]
    max_select: int


class QuizTestTakeResponse(BaseModel):
    id: UUID
    title: str
    description: str | None
    duration_minutes: int
    questions: list[QuizTestTakeQuestion]


class QuizTestAnswerInput(BaseModel):
    question_id: str = Field(..., min_length=1, max_length=120)
    selected: list[str] = Field(default_factory=list, max_length=15)


class QuizTestSubmitRequest(BaseModel):
    answers: list[QuizTestAnswerInput] = Field(default_factory=list, max_length=200)
    duration_seconds: int | None = Field(default=None, ge=0, le=86_400)


class QuizTestResultItem(BaseModel):
    question_id: str
    question: str
    domain: str | None
    options: list[QuizQuestionOption]
    selected: list[str]
    correct_answers: list[str]
    is_correct: bool
    explanation: str | None


class QuizTestSubmitResponse(BaseModel):
    attempt_id: UUID
    test_id: UUID
    test_title: str
    total: int
    correct: int
    score: float
    duration_seconds: int | None
    items: list[QuizTestResultItem]
