"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { useAuth } from "@/components/AuthProvider";
import { Markdown } from "@/components/Markdown";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  PageHeader,
  Spinner,
  cn,
} from "@/components/ui";
import { apiRequest } from "@/lib/api";
import type {
  QuizAttempt,
  QuizAttemptList,
  QuizTestList,
  QuizTestSubmitResult,
  QuizTestSummary,
  QuizTestTakeDetail,
} from "@/lib/types";

type Stage = "setup" | "taking" | "result";

const DOMAIN_LABELS: Record<string, string> = {
  Secure: "Thiết kế kiến trúc bảo mật",
  Resilient: "Thiết kế kiến trúc kiên cường",
  "High-Performing": "Thiết kế kiến trúc hiệu năng cao",
  "Cost-Optimized": "Thiết kế kiến trúc tối ưu chi phí",
};

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${minutes}:${rest.toString().padStart(2, "0")}`;
}

function domainLabel(code: string | null): string {
  if (!code) {
    return "Tổng hợp";
  }
  return DOMAIN_LABELS[code] ?? code;
}

export default function QuizPage() {
  const { isAdmin } = useAuth();
  const [stage, setStage] = useState<Stage>("setup");

  const [tests, setTests] = useState<QuizTestSummary[]>([]);
  const [loadingTests, setLoadingTests] = useState(true);
  const [testsError, setTestsError] = useState<string | null>(null);

  const [activeTest, setActiveTest] = useState<QuizTestTakeDetail | null>(null);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [loadingTestId, setLoadingTestId] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);

  const [result, setResult] = useState<QuizTestSubmitResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [attempts, setAttempts] = useState<QuizAttempt[]>([]);
  const [attemptsTotal, setAttemptsTotal] = useState(0);
  const [attemptsError, setAttemptsError] = useState<string | null>(null);
  const [loadingAttempts, setLoadingAttempts] = useState(true);
  const [attemptsLoaded, setAttemptsLoaded] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const [elapsed, setElapsed] = useState(0);
  const startedAtRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoSubmittedRef = useRef(false);

  useEffect(() => {
    let ignore = false;
    apiRequest<QuizTestList>("/quiz/tests")
      .then((data) => {
        if (ignore) {
          return;
        }
        setTests(data.items);
        setTestsError(null);
      })
      .catch((caught: unknown) => {
        if (ignore) {
          return;
        }
        setTestsError(
          caught instanceof Error ? caught.message : "Không tải được danh sách bài test.",
        );
      })
      .finally(() => {
        if (!ignore) {
          setLoadingTests(false);
        }
      });

    apiRequest<QuizAttemptList>("/quiz/attempts?limit=10")
      .then((data) => {
        if (ignore) {
          return;
        }
        setAttempts(data.items);
        setAttemptsTotal(data.total);
        setAttemptsError(null);
        setAttemptsLoaded(true);
      })
      .catch((caught: unknown) => {
        if (ignore) {
          return;
        }
        setAttemptsError(
          caught instanceof Error ? caught.message : "Không tải được lịch sử làm bài.",
        );
      })
      .finally(() => {
        if (!ignore) {
          setLoadingAttempts(false);
        }
      });

    return () => {
      ignore = true;
    };
  }, [reloadKey]);

  const startTest = async (testId: string) => {
    setLoadingTestId(testId);
    setStartError(null);
    setSubmitError(null);
    try {
      const detail = await apiRequest<QuizTestTakeDetail>(`/quiz/tests/${testId}`);
      if (detail.questions.length === 0) {
        setStartError("Bài test này chưa có câu hỏi nào.");
        return;
      }
      setActiveTest(detail);
      setAnswers({});
      setResult(null);
      autoSubmittedRef.current = false;
      startedAtRef.current = null;
      setElapsed(0);
      setStage("taking");
      window.scrollTo({ top: 0 });
    } catch (caught) {
      setStartError(caught instanceof Error ? caught.message : "Không tải được đề bài test.");
    } finally {
      setLoadingTestId(null);
    }
  };

  const submitTest = async () => {
    if (!activeTest || submitting) {
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const durationSeconds = startedAtRef.current
        ? Math.round((Date.now() - startedAtRef.current) / 1000)
        : 0;
      const data = await apiRequest<QuizTestSubmitResult>(
        `/quiz/tests/${activeTest.id}/submit`,
        {
          method: "POST",
          body: {
            answers: activeTest.questions.map((q) => ({
              question_id: q.id,
              selected: answers[q.id] ?? [],
            })),
            duration_seconds: durationSeconds,
          },
        },
      );
      setResult(data);
      setConfirmOpen(false);
      setStage("result");
      window.scrollTo({ top: 0 });
      setLoadingAttempts(true);
      setReloadKey((value) => value + 1);
    } catch (caught) {
      setSubmitError(caught instanceof Error ? caught.message : "Không nộp được bài.");
    } finally {
      setSubmitting(false);
    }
  };

  const submitTestRef = useRef(submitTest);
  useEffect(() => {
    submitTestRef.current = submitTest;
  });

  const totalAllowedSeconds = (activeTest?.duration_minutes ?? 30) * 60;
  const remainingSeconds = Math.max(0, totalAllowedSeconds - elapsed);

  useEffect(() => {
    if (stage !== "taking" || !activeTest) {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }
    startedAtRef.current = Date.now();
    timerRef.current = setInterval(() => {
      if (startedAtRef.current) {
        const nextElapsed = Math.floor((Date.now() - startedAtRef.current) / 1000);
        setElapsed(nextElapsed);
        if (
          nextElapsed >= activeTest.duration_minutes * 60 &&
          !autoSubmittedRef.current
        ) {
          autoSubmittedRef.current = true;
          void submitTestRef.current();
        }
      }
    }, 1000);
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [stage, activeTest]);

  const toggleAnswer = (questionId: string, optionLabel: string, maxSelect: number) => {
    setAnswers((previous) => {
      const current = previous[questionId] ?? [];
      if (maxSelect <= 1) {
        return { ...previous, [questionId]: [optionLabel] };
      }
      const exists = current.includes(optionLabel);
      if (exists) {
        return {
          ...previous,
          [questionId]: current.filter((item) => item !== optionLabel),
        };
      }
      return {
        ...previous,
        [questionId]: [...current, optionLabel],
      };
    });
  };

  const questions = useMemo(() => activeTest?.questions ?? [], [activeTest]);
  const answeredCount = useMemo(
    () => questions.filter((q) => (answers[q.id]?.length ?? 0) > 0).length,
    [questions, answers],
  );
  const unanswered = questions.length - answeredCount;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Luyện đề"
        description="Chọn bài test do quản trị viên biên soạn. Hỗ trợ giới hạn thời gian đếm ngược, câu hỏi nhiều phương án (A, B, C, D, E...) và câu hỏi chọn nhiều đáp án đúng."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin ? (
              <Link
                href="/admin?tab=tests"
                className="inline-flex min-h-9 items-center rounded-lg border border-line bg-white px-3 text-sm font-medium text-brand-800 hover:border-brand-300 hover:bg-brand-50"
              >
                Quản lý đề thi (Admin)
              </Link>
            ) : null}
            {stage !== "setup" ? (
              <Button variant="secondary" size="sm" onClick={() => setStage("setup")}>
                Về danh sách bài test
              </Button>
            ) : null}
          </div>
        }
      />

      {stage === "setup" ? (
        <Card>
          <div>
            <h2 className="text-base font-semibold text-brand-900">
              Danh sách bài test hiện có
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Mỗi bài test có thời gian quy định riêng. Khi hết giờ, hệ thống sẽ tự động nộp và
              chấm điểm.
            </p>
          </div>

          {startError ? (
            <div className="mt-4">
              <ErrorState message={startError} />
            </div>
          ) : null}

          {loadingTests ? (
            <div className="mt-6 flex justify-center py-8">
              <Spinner label="Đang tải danh sách bài test..." />
            </div>
          ) : testsError ? (
            <div className="mt-4">
              <ErrorState
                message={testsError}
                onRetry={() => {
                  setLoadingTests(true);
                  setTestsError(null);
                  setReloadKey((v) => v + 1);
                }}
              />
            </div>
          ) : tests.length === 0 ? (
            <div className="mt-4">
              <EmptyState
                title="Chưa có bài test nào được tạo"
                description={
                  isAdmin
                    ? "Bạn đang là Quản trị viên. Hãy vào trang Quản trị để tạo bài test mới hoặc nhập đề nhanh từ file .json."
                    : "Hiện quản trị viên chưa đăng tải bài test nào. Bạn vui lòng quay lại sau nhé."
                }
                action={
                  isAdmin ? (
                    <Link
                      href="/admin?tab=tests"
                      className="inline-flex min-h-10 items-center rounded-lg bg-brand-700 px-4 text-sm font-medium text-white hover:bg-brand-600"
                    >
                      Tạo bài test tại trang Quản trị
                    </Link>
                  ) : null
                }
              />
            </div>
          ) : (
            <ul className="mt-4 grid gap-3 sm:grid-cols-2">
              {tests.map((test) => {
                const isStarting = loadingTestId === test.id;
                return (
                  <li key={test.id}>
                    <div className="flex h-full flex-col justify-between rounded-xl border border-line bg-surface/40 p-4 transition-colors hover:border-brand-300 hover:bg-white">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone="brand">{test.duration_minutes} phút</Badge>
                          <Badge tone="muted">{test.question_count} câu hỏi</Badge>
                          {test.multi_answer_count > 0 ? (
                            <Badge tone="accent">
                              {test.multi_answer_count} câu nhiều đáp án
                            </Badge>
                          ) : null}
                        </div>
                        <h3 className="mt-2.5 text-base font-semibold text-brand-900">
                          {test.title}
                        </h3>
                        {test.description ? (
                          <p className="mt-1 text-sm text-muted">{test.description}</p>
                        ) : null}
                      </div>
                      <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
                        <span className="text-xs text-muted">
                          Cập nhật {formatDate(test.updated_at)}
                        </span>
                        <Button
                          size="sm"
                          onClick={() => void startTest(test.id)}
                          disabled={loadingTestId !== null}
                        >
                          {isStarting ? "Đang mở đề..." : "Bắt đầu làm bài"}
                        </Button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      ) : null}

      {stage === "taking" && activeTest ? (
        <div className="flex flex-col gap-4">
          <Card className="sticky top-2 z-20 flex flex-wrap items-center justify-between gap-3 border-brand-300 bg-white/95 shadow-md backdrop-blur">
            <div>
              <p className="text-sm font-semibold text-brand-900">
                {activeTest.title} · {questions.length} câu
              </p>
              <p className="mt-0.5 text-xs text-muted">
                Đã trả lời {answeredCount}/{questions.length} câu · Giới hạn{" "}
                {activeTest.duration_minutes} phút
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div
                className={cn(
                  "rounded-lg border px-3 py-1.5 text-sm font-semibold tabular-nums",
                  remainingSeconds <= 60
                    ? "animate-pulse border-danger bg-danger-soft text-danger"
                    : remainingSeconds <= 300
                      ? "border-[#f6dcae] bg-accent-soft text-[#8a5a0f]"
                      : "border-brand-200 bg-brand-50 text-brand-900",
                )}
                aria-label="Thời gian còn lại"
              >
                ⏱ Còn lại: {formatDuration(remainingSeconds)}
              </div>
              <div
                className="hidden h-2 w-28 overflow-hidden rounded-full bg-surface sm:block"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={questions.length}
                aria-valuenow={answeredCount}
                aria-label="Tiến độ trả lời"
              >
                <div
                  className="h-full rounded-full bg-brand-600 transition-[width]"
                  style={{
                    width: `${questions.length ? (answeredCount / questions.length) * 100 : 0}%`,
                  }}
                />
              </div>
              <Button size="sm" onClick={() => setConfirmOpen(true)} disabled={submitting}>
                Nộp bài
              </Button>
            </div>
          </Card>

          {submitError ? <ErrorState message={submitError} /> : null}

          <ol className="flex flex-col gap-4">
            {questions.map((question, index) => {
              const selectedList = answers[question.id] ?? [];
              const isMulti = question.max_select > 1;
              return (
                <li key={question.id}>
                  <Card>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="text-sm font-semibold leading-relaxed text-brand-900">
                        <span className="mr-2 inline-flex size-6 items-center justify-center rounded-full bg-brand-700 text-xs text-white">
                          {index + 1}
                        </span>
                        <span className="whitespace-pre-wrap">{question.question}</span>
                      </p>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <Badge tone={isMulti ? "accent" : "brand"}>
                          {isMulti
                            ? `Chọn ${question.max_select} đáp án (Nhiều đáp án)`
                            : "Chọn 1 đáp án"}
                        </Badge>
                        {question.domain ? (
                          <Badge tone="muted">{domainLabel(question.domain)}</Badge>
                        ) : null}
                      </div>
                    </div>

                    <fieldset className="mt-3">
                      <legend className="sr-only">Chọn đáp án cho câu {index + 1}</legend>
                      <div className="flex flex-col gap-2">
                        {question.options.map((option) => {
                          const selected = selectedList.includes(option.label);
                          return (
                            <label
                              key={option.label}
                              className={cn(
                                "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors",
                                selected
                                  ? "border-brand-500 bg-brand-50 text-brand-900"
                                  : "border-line bg-white hover:border-brand-200 hover:bg-surface",
                              )}
                            >
                              <input
                                type={isMulti ? "checkbox" : "radio"}
                                name={`q-${question.id}`}
                                value={option.label}
                                checked={selected}
                                onChange={() =>
                                  toggleAnswer(
                                    question.id,
                                    option.label,
                                    question.max_select,
                                  )
                                }
                                className="mt-0.5 size-4 accent-[#1F4E79]"
                              />
                              <span className="whitespace-pre-wrap">
                                <span className="mr-2 font-semibold">{option.label}.</span>
                                {option.text}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>
                  </Card>
                </li>
              );
            })}
          </ol>

          <div className="flex flex-col items-center gap-2 rounded-xl border border-line bg-white px-4 py-4">
            <p className="text-sm text-muted">
              {unanswered > 0
                ? `Còn ${unanswered} câu chưa trả lời. Bạn vẫn có thể nộp bài.`
                : "Bạn đã trả lời đủ các câu. Sẵn sàng nộp bài."}
            </p>
            <Button onClick={() => setConfirmOpen(true)} disabled={submitting}>
              Nộp bài và xem đáp án
            </Button>
          </div>
        </div>
      ) : null}

      {stage === "result" && result ? (
        <div className="flex flex-col gap-4">
          <Card className="border-brand-200 bg-gradient-to-br from-white to-brand-50">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm text-muted">{result.test_title}</p>
                <p className="mt-1 text-3xl font-semibold text-brand-900">
                  {result.correct}/{result.total} câu đúng
                </p>
                <p className="mt-1 text-sm text-muted">
                  Điểm {Math.round(result.score * 100)}% · Thời gian làm bài{" "}
                  {formatDuration(result.duration_seconds ?? elapsed)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  onClick={() => void startTest(result.test_id)}
                  disabled={loadingTestId !== null}
                >
                  Làm lại đề này
                </Button>
                <Button onClick={() => setStage("setup")}>Chọn đề khác</Button>
              </div>
            </div>
          </Card>

          <ol className="flex flex-col gap-3">
            {result.items.map((item, index) => (
              <li key={item.question_id}>
                <Card
                  className={cn(
                    "border-l-4",
                    item.is_correct ? "border-l-success" : "border-l-danger",
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm font-semibold leading-relaxed text-brand-900">
                      <span className="mr-2">{index + 1}.</span>
                      <span className="whitespace-pre-wrap">{item.question}</span>
                    </p>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {item.correct_answers.length > 1 ? (
                        <Badge tone="accent">
                          Chọn {item.correct_answers.length} đáp án
                        </Badge>
                      ) : null}
                      <Badge tone={item.is_correct ? "success" : "danger"}>
                        {item.is_correct ? "Đúng" : "Sai"}
                      </Badge>
                    </div>
                  </div>

                  <ul className="mt-3 flex flex-col gap-1.5 text-sm">
                    {item.options.map((opt) => {
                      const isUserSelected = item.selected.includes(opt.label);
                      const isCorrectOption = item.correct_answers.includes(opt.label);
                      return (
                        <li
                          key={opt.label}
                          className={cn(
                            "flex items-start justify-between gap-2 rounded-lg border px-3 py-2",
                            isCorrectOption
                              ? "border-[#c7e6d5] bg-success-soft text-success"
                              : isUserSelected
                                ? "border-[#f0cccc] bg-danger-soft text-danger"
                                : "border-line bg-white text-ink",
                          )}
                        >
                          <span className="whitespace-pre-wrap">
                            <strong className="mr-2">{opt.label}.</strong>
                            {opt.text}
                          </span>
                          <span className="flex shrink-0 items-center gap-1">
                            {isUserSelected ? (
                              <Badge tone={isCorrectOption ? "success" : "danger"}>
                                Bạn chọn
                              </Badge>
                            ) : null}
                            {isCorrectOption ? (
                              <Badge tone="success">Đáp án đúng</Badge>
                            ) : null}
                          </span>
                        </li>
                      );
                    })}
                  </ul>

                  <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                    <div className="rounded-lg bg-surface px-3 py-2">
                      <dt className="text-xs text-muted">Bạn đã chọn</dt>
                      <dd className="mt-0.5 font-medium text-ink">
                        {item.selected.length > 0 ? item.selected.join(", ") : "Chưa trả lời"}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-success-soft px-3 py-2">
                      <dt className="text-xs text-success">Đáp án đúng của đề</dt>
                      <dd className="mt-0.5 font-medium text-success">
                        {item.correct_answers.join(", ")}
                      </dd>
                    </div>
                  </dl>

                  {item.explanation ? (
                    <div className="mt-3 rounded-lg border border-brand-100 bg-brand-50/60 px-3 py-2.5">
                      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-brand-700">
                        Giải thích
                      </p>
                      <Markdown>{item.explanation}</Markdown>
                    </div>
                  ) : null}
                </Card>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      <Card>
        <h2 className="text-base font-semibold text-brand-900">Lịch sử làm bài gần đây</h2>
        {loadingAttempts && !attemptsLoaded ? (
          <div className="mt-3">
            <Spinner label="Đang tải lịch sử..." />
          </div>
        ) : attemptsError ? (
          <div className="mt-3">
            <ErrorState
              message={attemptsError}
              onRetry={() => {
                setLoadingAttempts(true);
                setAttemptsError(null);
                setReloadKey((value) => value + 1);
              }}
            />
          </div>
        ) : attempts.length === 0 ? (
          <div className="mt-3">
            <EmptyState
              title="Chưa có lượt làm bài nào"
              description="Kết quả mỗi lượt luyện đề sẽ được lưu tự động vào đây để bạn theo dõi tiến bộ."
            />
          </div>
        ) : (
          <>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                    <th className="py-2 pr-3 font-medium">Thời điểm</th>
                    <th className="py-2 pr-3 font-medium">Bài test / Lĩnh vực</th>
                    <th className="py-2 pr-3 font-medium">Kết quả</th>
                    <th className="py-2 pr-3 font-medium">Thời gian</th>
                    <th className="py-2 font-medium">Điểm</th>
                  </tr>
                </thead>
                <tbody>
                  {attempts.map((attempt) => (
                    <tr key={attempt.id} className="border-b border-line last:border-0">
                      <td className="py-2 pr-3 text-muted">{formatDate(attempt.created_at)}</td>
                      <td className="py-2 pr-3 font-medium text-brand-900">
                        {attempt.test_title || domainLabel(attempt.domain)}
                      </td>
                      <td className="py-2 pr-3">
                        {attempt.correct}/{attempt.total}
                      </td>
                      <td className="py-2 pr-3 text-muted">
                        {attempt.duration_seconds != null
                          ? formatDuration(attempt.duration_seconds)
                          : "—"}
                      </td>
                      <td className="py-2">
                        <span
                          className={cn(
                            "font-medium",
                            attempt.score >= 0.7 ? "text-success" : "text-danger",
                          )}
                        >
                          {Math.round(attempt.score * 100)}%
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted">
              Hiển thị {attempts.length}/{attemptsTotal} lượt gần nhất.
            </p>
          </>
        )}
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        title="Nộp bài?"
        description={
          unanswered > 0
            ? `Bạn còn ${unanswered} câu chưa trả lời. Các câu bỏ trống hoặc chọn thiếu đáp án sẽ được tính là sai. Vẫn nộp bài?`
            : "Bài làm sẽ được chấm ngay và lưu vào lịch sử. Tiếp tục nộp?"
        }
        confirmLabel="Nộp bài"
        busy={submitting}
        onConfirm={() => void submitTest()}
        onClose={() => setConfirmOpen(false)}
      />
    </div>
  );
}
