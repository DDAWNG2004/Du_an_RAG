from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.models.quiz_schemas import QuizTestQuestionAdmin
from app.services.quiz_tests import coerce_import_payload


def test_question_supports_five_or_more_options_and_multi_answers():
    q = QuizTestQuestionAdmin.model_validate(
        {
            "question": "Chọn 2 dịch vụ lưu trữ đối tượng và tệp của AWS?",
            "domain": "Resilient",
            "options": [
                {"label": "A", "text": "Amazon S3"},
                {"label": "B", "text": "Amazon EC2"},
                {"label": "C", "text": "Amazon EFS"},
                {"label": "D", "text": "AWS IAM"},
                {"label": "E", "text": "Amazon Route 53"},
                {"label": "F", "text": "AWS KMS"},
            ],
            "correct_answers": ["c", "a"],
            "explanation": "S3 và EFS là 2 dịch vụ lưu trữ.",
        }
    )
    assert [opt.label for opt in q.options] == ["A", "B", "C", "D", "E", "F"]
    assert q.correct_answers == ["A", "C"]


def test_question_rejects_invalid_correct_answer_label():
    with pytest.raises(ValidationError):
        QuizTestQuestionAdmin.model_validate(
            {
                "question": "Câu hỏi lỗi đáp án?",
                "options": [
                    {"label": "A", "text": "Đáp án A"},
                    {"label": "B", "text": "Đáp án B"},
                ],
                "correct_answers": ["E"],
            }
        )


def test_coerce_import_payload_accepts_flexible_json_formats():
    # Định dạng 1: đối tượng đề thi chuẩn
    single = coerce_import_payload(
        {
            "title": "Đề 1",
            "duration_minutes": 45,
            "questions": [
                {
                    "question": "Câu 1?",
                    "options": {
                        "A": "Opt A",
                        "B": "Opt B",
                        "C": "Opt C",
                        "D": "Opt D",
                        "E": "Opt E",
                    },
                    "correct_answer": "A, E",
                }
            ],
        }
    )
    assert len(single) == 1
    assert single[0].title == "Đề 1"
    assert single[0].duration_minutes == 45
    assert single[0].questions[0].correct_answers == ["A", "E"]
    assert len(single[0].questions[0].options) == 5

    # Định dạng 2: mảng câu hỏi thuần
    questions_only = coerce_import_payload(
        [
            {
                "question": "Câu 2?",
                "options": ["Phương án 1", "Phương án 2", "Phương án 3", "Phương án 4"],
                "correct_answers": ["B", "D"],
            }
        ],
        default_title="Đề nhập nhanh",
        default_duration_minutes=25,
    )
    assert len(questions_only) == 1
    assert questions_only[0].title == "Đề nhập nhanh"
    assert questions_only[0].duration_minutes == 25
    assert questions_only[0].questions[0].correct_answers == ["B", "D"]
