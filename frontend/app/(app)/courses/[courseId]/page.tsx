"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Markdown } from "@/components/Markdown";
import { RagChatPanel } from "@/components/RagChatPanel";
import { Badge, Button, Card, ErrorState, Spinner, cn } from "@/components/ui";
import { apiRequest, resolveCourseMediaUrl } from "@/lib/api";
import type {
  CourseLearnerDetail,
  CourseLessonLearner,
  CourseModuleLearner,
  CourseQuizSubmitResult,
  CourseSectionLearner,
  LessonProgressResult,
} from "@/lib/types";

interface FlatLessonEntry {
  mod: CourseModuleLearner;
  sec: CourseSectionLearner;
  lesson: CourseLessonLearner;
}

function extractYouTubeEmbedUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (u.hostname.includes("youtu.be")) {
      const id = u.pathname.replace("/", "").trim();
      return id ? `https://www.youtube.com/embed/${id}` : null;
    }
    if (u.hostname.includes("youtube.com")) {
      if (u.pathname.startsWith("/embed/")) {
        return rawUrl;
      }
      const v = u.searchParams.get("v");
      if (v) {
        return `https://www.youtube.com/embed/${v}`;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function lessonSummaryTags(lesson: CourseLessonLearner): { icon: string; label: string } {
  if (lesson.lesson_type === "quiz") {
    return { icon: "📝", label: `Trắc nghiệm (${lesson.quiz_question_count} câu)` };
  }
  const parts: string[] = [];
  if (lesson.video_source !== "none") parts.push("Video");
  if (lesson.audio_source !== "none") parts.push("Âm thanh");
  if (parts.length === 0) {
    parts.push("Bài học");
  }
  const icon =
    lesson.video_source !== "none"
      ? "🎬"
      : lesson.audio_source !== "none"
        ? "🎧"
        : "📄";
  return { icon, label: parts.join(" + ") };
}

function lessonHasMedia(lesson: CourseLessonLearner): boolean {
  return (
    lesson.lesson_type === "content" &&
    ((lesson.video_source !== "none" && Boolean(lesson.video_url)) ||
      (lesson.audio_source !== "none" && Boolean(lesson.audio_url)))
  );
}

export default function CoursePlayerPage() {
  const params = useParams<{ courseId: string }>();
  const courseId = params?.courseId ?? "";

  const [course, setCourse] = useState<CourseLearnerDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(false);
  const [collapsedModules, setCollapsedModules] = useState<Record<string, boolean>>({});
  const [activeLessonId, setActiveLessonId] = useState<string | null>(null);

  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [completing, setCompleting] = useState(false);

  // Local live watch % tracking per lesson
  const [liveWatchMap, setLiveWatchMap] = useState<Record<string, number>>({});
  const lastReportedPctRef = useRef<Record<string, number>>({});

  // Inline Quiz State
  const [quizAnswers, setQuizAnswers] = useState<Record<string, string[]>>({});
  const [quizSubmitting, setQuizSubmitting] = useState(false);
  const [quizResult, setQuizResult] = useState<CourseQuizSubmitResult | null>(null);

  // RAG Chat Prompt Trigger
  const [ragPrompt, setRagPrompt] = useState<{ id: number; text: string } | null>(null);

  const loadCourse = useCallback(
    async (preserveActiveId?: string | null) => {
      if (!courseId) return;
      try {
        const data = await apiRequest<CourseLearnerDetail>(`/courses/${courseId}`);
        setCourse(data);
        setError(null);
        setActiveLessonId((prev) => {
          const target = preserveActiveId ?? prev ?? data.first_unfinished_lesson_id;
          const allIds = data.modules.flatMap((m) =>
            m.sections.flatMap((s) => s.lessons.map((l) => l.id)),
          );
          if (target && allIds.includes(target)) {
            return target;
          }
          return data.first_unfinished_lesson_id ?? allIds[0] ?? null;
        });
      } catch (caught: unknown) {
        setError(caught instanceof Error ? caught.message : "Không tải được nội dung khóa học.");
      } finally {
        setLoading(false);
      }
    },
    [courseId],
  );

  useEffect(() => {
    let ignore = false;
    if (!courseId) return;
    apiRequest<CourseLearnerDetail>(`/courses/${courseId}`)
      .then((data) => {
        if (ignore) return;
        setCourse(data);
        setError(null);
        setActiveLessonId((prev) => {
          const target = prev ?? data.first_unfinished_lesson_id;
          const allIds = data.modules.flatMap((m) =>
            m.sections.flatMap((s) => s.lessons.map((l) => l.id)),
          );
          if (target && allIds.includes(target)) {
            return target;
          }
          return data.first_unfinished_lesson_id ?? allIds[0] ?? null;
        });
      })
      .catch((caught: unknown) => {
        if (ignore) return;
        setError(caught instanceof Error ? caught.message : "Không tải được nội dung khóa học.");
      })
      .finally(() => {
        if (!ignore) {
          setLoading(false);
        }
      });
    return () => {
      ignore = true;
    };
  }, [courseId]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const flatLessons = useMemo<FlatLessonEntry[]>(() => {
    if (!course) return [];
    const list: FlatLessonEntry[] = [];
    for (const mod of course.modules) {
      for (const sec of mod.sections) {
        for (const lesson of sec.lessons) {
          list.push({ mod, sec, lesson });
        }
      }
    }
    return list;
  }, [course]);

  const activeIndex = useMemo(
    () => flatLessons.findIndex((entry) => entry.lesson.id === activeLessonId),
    [flatLessons, activeLessonId],
  );
  const activeEntry = activeIndex >= 0 ? flatLessons[activeIndex] : flatLessons[0] ?? null;
  const activeLesson = activeEntry?.lesson ?? null;

  const currentWatchPct = activeLesson
    ? Math.max(activeLesson.watch_percent, liveWatchMap[activeLesson.id] ?? 0)
    : 0;

  const reportWatchPercent = useCallback(
    async (lessonId: string, pct: number) => {
      if (!courseId) return;
      const clamped = Math.max(0, Math.min(100, Math.round(pct)));
      setLiveWatchMap((prev) => ({
        ...prev,
        [lessonId]: Math.max(prev[lessonId] ?? 0, clamped),
      }));
      const prevSent = lastReportedPctRef.current[lessonId] ?? 0;
      if (clamped < prevSent + 10 && clamped < 100) {
        return;
      }
      lastReportedPctRef.current[lessonId] = clamped;
      try {
        await apiRequest<LessonProgressResult>(
          `/courses/${courseId}/lessons/${lessonId}/progress`,
          {
            method: "POST",
            body: { watch_percent: clamped },
          },
        );
      } catch {
        // Ignore transient background watch sync errors
      }
    },
    [courseId],
  );

  // Track elapsed time gently for embedded YouTube iframes where browser blocks cross-origin timeupdate
  useEffect(() => {
    if (
      !activeLesson ||
      activeLesson.is_locked ||
      activeLesson.completed ||
      activeLesson.lesson_type !== "content" ||
      activeLesson.video_source !== "url" ||
      !activeLesson.video_url ||
      !extractYouTubeEmbedUrl(activeLesson.video_url)
    ) {
      return;
    }
    const lid = activeLesson.id;
    const timer = setInterval(() => {
      setLiveWatchMap((prev) => {
        const nextVal = Math.min(100, Math.max(prev[lid] ?? activeLesson.watch_percent, 0) + 5);
        void reportWatchPercent(lid, nextVal);
        return { ...prev, [lid]: nextVal };
      });
    }, 3000);
    return () => clearInterval(timer);
  }, [activeLesson, reportWatchPercent]);

  const selectLesson = (lesson: CourseLessonLearner) => {
    if (lesson.is_locked) {
      setActionError("Bài học đang bị khóa. Hãy hoàn thành bài học liền trước để mở khóa.");
      return;
    }
    setActionError(null);
    setQuizAnswers({});
    setQuizResult(null);
    setActiveLessonId(lesson.id);
  };

  const handleCompleteAndNext = async () => {
    if (!course || !activeLesson) return;
    setActionError(null);

    const nextEntry =
      activeIndex >= 0 && activeIndex + 1 < flatLessons.length
        ? flatLessons[activeIndex + 1]
        : null;

    if (activeLesson.completed) {
      if (nextEntry) {
        setQuizAnswers({});
        setQuizResult(null);
        setActiveLessonId(nextEntry.lesson.id);
      }
      return;
    }

    setCompleting(true);
    try {
      const res = await apiRequest<LessonProgressResult>(
        `/courses/${course.id}/lessons/${activeLesson.id}/progress`,
        {
          method: "POST",
          body: { watch_percent: currentWatchPct, completed: true },
        },
      );
      setNotice(`Đã hoàn thành "${activeLesson.title}"!`);
      const nextTargetId = res.next_lesson_id ?? activeLesson.id;
      setQuizAnswers({});
      setQuizResult(null);
      await loadCourse(nextTargetId);
    } catch (caught: unknown) {
      setActionError(
        caught instanceof Error ? caught.message : "Chưa thể đánh dấu hoàn thành bài học.",
      );
    } finally {
      setCompleting(false);
    }
  };

  const toggleQuizChoice = (questionId: string, label: string, maxSelect: number) => {
    if (quizResult) return;
    setQuizAnswers((prev) => {
      const current = prev[questionId] ?? [];
      if (maxSelect <= 1) {
        return { ...prev, [questionId]: [label] };
      }
      if (current.includes(label)) {
        return { ...prev, [questionId]: current.filter((x) => x !== label) };
      }
      if (current.length >= maxSelect) {
        return prev;
      }
      return { ...prev, [questionId]: [...current, label] };
    });
  };

  const handleSubmitQuiz = async () => {
    if (!course || !activeLesson) return;
    setActionError(null);
    setQuizSubmitting(true);
    try {
      const payload = {
        answers: activeLesson.quiz_questions.map((q) => ({
          question_id: q.id,
          selected: quizAnswers[q.id] ?? [],
        })),
      };
      const res = await apiRequest<CourseQuizSubmitResult>(
        `/courses/${course.id}/lessons/${activeLesson.id}/quiz-submit`,
        { method: "POST", body: payload },
      );
      setQuizResult(res);
      if (res.passed) {
        setNotice(`Chúc mừng! Bạn đạt ${res.score}% và đã hoàn thành bài kiểm tra.`);
        await loadCourse(activeLesson.id);
      } else {
        setActionError(
          `Bạn đạt ${res.score}% (cần tối thiểu ${res.passing_score}%). Hãy xem giải thích và làm lại.`,
        );
      }
    } catch (caught: unknown) {
      setActionError(caught instanceof Error ? caught.message : "Không nộp được bài kiểm tra.");
    } finally {
      setQuizSubmitting(false);
    }
  };

  const askChatbotCurrentLesson = () => {
    if (!activeLesson) return;
    setRightOpen(true);
    setRagPrompt({
      id: Date.now(),
      text: `Hãy tóm tắt kiến thức trọng tâm và lưu ý khi thi AWS SAA-C03 liên quan đến bài học "${activeLesson.title}".`,
    });
  };

  if (loading) {
    return (
      <div className="flex justify-center py-24">
        <Spinner label="Đang tải khóa học..." />
      </div>
    );
  }

  if (error || !course) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <ErrorState
          message={error ?? "Không tìm thấy khóa học."}
          onRetry={() => {
            setLoading(true);
            void loadCourse(null);
          }}
        />
      </div>
    );
  }

  const needWatchGate = Boolean(
    activeLesson &&
      course.require_media_watch &&
      lessonHasMedia(activeLesson) &&
      !activeLesson.completed &&
      currentWatchPct < course.min_watch_percent,
  );

  const youtubeEmbed =
    activeLesson?.video_source === "url" && activeLesson.video_url
      ? extractYouTubeEmbedUrl(activeLesson.video_url)
      : null;

  return (
    <div className="flex h-[calc(100dvh-4rem)] flex-col overflow-hidden bg-surface">
      {/* TOP COURSE PLAYER TOOLBAR */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-white px-3 py-2 text-xs sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href="/courses"
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-line bg-white px-2.5 font-medium text-brand-800 hover:border-brand-300 hover:bg-brand-50"
          >
            ← Khóa học
          </Link>
          <button
            type="button"
            onClick={() => setLeftOpen((v) => !v)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 font-medium text-brand-900 hover:border-brand-300 hover:bg-brand-50"
            title="Ẩn / Hiện thanh mục lục khóa học"
          >
            <svg viewBox="0 0 24 24" fill="none" className="size-4" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" strokeWidth="1.7" />
              <path d="M9 4v16" stroke="currentColor" strokeWidth="1.7" />
            </svg>
            <span className="hidden sm:inline">{leftOpen ? "Ẩn mục lục" : "Mở mục lục"}</span>
          </button>
          {activeEntry ? (
            <span className="hidden truncate text-muted md:inline">
              {activeEntry.mod.title} › {activeEntry.sec.title}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="hidden text-muted sm:inline">Tiến độ:</span>
            <div className="h-2 w-24 overflow-hidden rounded-full bg-surface sm:w-32">
              <div
                className="h-full rounded-full bg-success transition-all duration-300"
                style={{ width: `${course.progress_percent}%` }}
              />
            </div>
            <span className="font-semibold tabular-nums text-brand-900">
              {course.completed_lessons}/{course.lesson_count} ({course.progress_percent}%)
            </span>
          </div>

          <button
            type="button"
            onClick={() => setRightOpen((v) => !v)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 font-medium text-brand-900 hover:border-brand-300 hover:bg-brand-50"
            title="Ẩn / Hiện khung Chatbot RAG"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              className="size-4 text-brand-700"
              aria-hidden="true"
            >
              <path
                d="M4 5.5h16v10H9l-4.5 3.5v-3.5H4z"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinejoin="round"
              />
              <path d="M8 9.5h8M8 12.5h5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
            <span className="hidden sm:inline">
              {rightOpen ? "Ẩn Chatbot RAG" : "Mở Chatbot RAG"}
            </span>
          </button>
        </div>
      </div>

      {/* 3-COLUMN COURSERA BODY */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* LEFT SIDEBAR: MODULES -> SECTIONS -> LESSONS */}
        <aside
          className={cn(
            "shrink-0 overflow-y-auto border-r border-line bg-white transition-all duration-200",
            leftOpen ? "w-80 opacity-100" : "w-0 overflow-hidden border-r-0 opacity-0",
          )}
        >
          <div className="w-80">
            <div className="border-b border-line p-3.5">
              <h2 className="text-sm font-bold leading-snug text-brand-900">{course.title}</h2>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Badge tone="brand">
                  {course.require_sequential ? "🔒 Học tuần tự" : "🔓 Học tự do"}
                </Badge>
                <Badge tone="muted">
                  {course.require_media_watch
                    ? `⏱ Xem ≥ ${course.min_watch_percent}%`
                    : "✓ Tự bấm hoàn thành"}
                </Badge>
              </div>
            </div>

            <div className="flex flex-col gap-3 p-2.5">
              {course.modules.length === 0 ? (
                <p className="p-3 text-xs text-muted">Khóa học chưa có Module nào.</p>
              ) : (
                course.modules.map((mod) => {
                  const isCollapsed = Boolean(collapsedModules[mod.id]);
                  const modLessons = mod.sections.flatMap((s) => s.lessons);
                  const modDone = modLessons.filter((l) => l.completed).length;

                  return (
                    <div
                      key={mod.id}
                      className="rounded-xl border border-line bg-surface/40 p-2.5"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedModules((prev) => ({
                            ...prev,
                            [mod.id]: !prev[mod.id],
                          }))
                        }
                        className="flex w-full items-center justify-between gap-2 text-left text-xs font-bold text-brand-900"
                      >
                        <span className="leading-snug">{mod.title}</span>
                        <span className="shrink-0 font-medium text-muted">
                          {modDone}/{modLessons.length} {isCollapsed ? "▸" : "▾"}
                        </span>
                      </button>

                      {!isCollapsed ? (
                        <div className="mt-2.5 flex flex-col gap-2.5">
                          {mod.sections.map((sec) => (
                            <div key={sec.id} className="flex flex-col gap-1">
                              <div className="flex items-center justify-between rounded-md bg-brand-50/70 px-2 py-1 text-xs font-semibold text-brand-800">
                                <span className="leading-snug">{sec.title}</span>
                                <span className="ml-1 shrink-0 font-normal text-muted">
                                  {sec.lessons.length}
                                </span>
                              </div>
                              <div className="flex flex-col gap-1 pl-0.5">
                                {sec.lessons.map((lesson) => {
                                  const isActive = lesson.id === activeLesson?.id;
                                  const meta = lessonSummaryTags(lesson);
                                  const icon = lesson.completed
                                    ? "✅"
                                    : lesson.is_locked
                                      ? "🔒"
                                      : meta.icon;
                                  return (
                                    <button
                                      key={lesson.id}
                                      type="button"
                                      onClick={() => selectLesson(lesson)}
                                      className={cn(
                                        "flex w-full items-start gap-2 rounded-lg border p-2 text-left text-xs transition-colors",
                                        isActive
                                          ? "border-brand-500 bg-brand-50 font-semibold text-brand-900"
                                          : lesson.is_locked
                                            ? "cursor-not-allowed border-transparent bg-transparent text-muted opacity-60"
                                            : "border-transparent bg-white text-ink hover:border-brand-200 hover:bg-brand-50/40",
                                      )}
                                    >
                                      <span className="mt-0.5 shrink-0">{icon}</span>
                                      <div className="min-w-0 flex-1">
                                        <p className="leading-snug">{lesson.title}</p>
                                        <p className="mt-0.5 text-[11px] font-normal text-muted">
                                          {meta.label}
                                          {lesson.duration_label ? ` · ${lesson.duration_label}` : ""}
                                        </p>
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </aside>

        {/* CENTER PANEL: LESSON CONTENT (VIDEO + AUDIO + MARKDOWN OR QUIZ) */}
        <section className="flex min-w-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6">
          <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-4">
            {notice ? (
              <p role="status" className="rounded-lg bg-success-soft px-4 py-2.5 text-sm text-success">
                {notice}
              </p>
            ) : null}
            {actionError ? (
              <p role="alert" className="rounded-lg bg-danger-soft px-4 py-2.5 text-sm text-danger">
                {actionError}
              </p>
            ) : null}

            {!activeLesson ? (
              <Card>
                <p className="text-sm text-muted">Khóa học này chưa có bài học nào.</p>
              </Card>
            ) : (
              <>
                {/* Lesson Header */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs">
                      <Badge tone="brand">{activeEntry?.sec.title}</Badge>
                      <span className="text-muted">
                        {lessonSummaryTags(activeLesson).icon} {lessonSummaryTags(activeLesson).label}
                        {activeLesson.duration_label ? ` · ${activeLesson.duration_label}` : ""}
                      </span>
                      {activeLesson.completed ? (
                        <Badge tone="success">✓ Đã hoàn thành</Badge>
                      ) : (
                        <Badge tone="muted">Đang học</Badge>
                      )}
                    </div>
                    <h1 className="text-xl font-bold leading-snug text-brand-900">
                      {activeLesson.title}
                    </h1>
                  </div>
                  <Button variant="secondary" size="sm" onClick={askChatbotCurrentLesson}>
                    ✨ Hỏi Chatbot về bài này
                  </Button>
                </div>

                {/* Main Content Card */}
                <Card className="overflow-hidden p-0">
                  {activeLesson.lesson_type === "content" ? (
                    <div>
                      {/* 1. Optional Video */}
                      {activeLesson.video_source !== "none" && activeLesson.video_url ? (
                        <div className="border-b border-line bg-brand-950">
                          {youtubeEmbed ? (
                            <div className="aspect-video w-full">
                              <iframe
                                src={youtubeEmbed}
                                title={activeLesson.title}
                                className="h-full w-full"
                                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                allowFullScreen
                              />
                            </div>
                          ) : (
                            <video
                              key={activeLesson.id}
                              controls
                              playsInline
                              src={resolveCourseMediaUrl(activeLesson.video_url)}
                              className="aspect-video max-h-[520px] w-full bg-black"
                              onTimeUpdate={(e) => {
                                const el = e.currentTarget;
                                if (el.duration > 0) {
                                  const pct = (el.currentTime / el.duration) * 100;
                                  void reportWatchPercent(activeLesson.id, pct);
                                }
                              }}
                              onEnded={() => {
                                void reportWatchPercent(activeLesson.id, 100);
                              }}
                            />
                          )}
                          {course.require_media_watch ? (
                            <div className="flex items-center justify-between gap-2 bg-brand-900/90 px-4 py-2 text-xs text-white/90">
                              <span>
                                Tiến độ xem bài giảng: <strong>{currentWatchPct}%</strong> / Yêu cầu
                                tối thiểu <strong>{course.min_watch_percent}%</strong>
                              </span>
                              <div className="h-1.5 w-28 overflow-hidden rounded-full bg-white/20">
                                <div
                                  className="h-full bg-success transition-all"
                                  style={{ width: `${currentWatchPct}%` }}
                                />
                              </div>
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {/* 2. Optional Audio */}
                      {activeLesson.audio_source !== "none" && activeLesson.audio_url ? (
                        <div className="border-b border-line bg-surface/60 p-4 sm:p-5">
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-brand-900">
                              🎧 Âm thanh bài giảng
                            </span>
                            {course.require_media_watch ? (
                              <span className="text-muted">
                                Đã nghe: <strong>{currentWatchPct}%</strong> (yêu cầu ≥{" "}
                                {course.min_watch_percent}%)
                              </span>
                            ) : null}
                          </div>
                          <audio
                            key={`${activeLesson.id}-audio`}
                            controls
                            src={resolveCourseMediaUrl(activeLesson.audio_url)}
                            className="w-full"
                            onTimeUpdate={(e) => {
                              const el = e.currentTarget;
                              if (el.duration > 0) {
                                const pct = (el.currentTime / el.duration) * 100;
                                void reportWatchPercent(activeLesson.id, pct);
                              }
                            }}
                            onEnded={() => {
                              void reportWatchPercent(activeLesson.id, 100);
                            }}
                          />
                        </div>
                      ) : null}

                      {/* 3. Integrated Text / Markdown */}
                      {activeLesson.content_markdown && activeLesson.content_markdown.trim() ? (
                        <div className="p-5 sm:p-6">
                          <Markdown>{activeLesson.content_markdown}</Markdown>
                        </div>
                      ) : !lessonHasMedia(activeLesson) ? (
                        <div className="p-6 text-sm text-muted">
                          Bài học này chưa có nội dung hiển thị.
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    /* QUIZ LESSON */
                    <div className="flex flex-col gap-4 p-5 sm:p-6">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3 text-xs">
                        <span className="text-muted">
                          Cần đạt tối thiểu{" "}
                          <strong className="text-brand-900">{activeLesson.passing_score}%</strong>{" "}
                          để hoàn thành bài kiểm tra và mở khóa bài tiếp theo.
                        </span>
                        <div className="flex items-center gap-2">
                          <Badge tone="brand">{activeLesson.quiz_questions.length} câu hỏi</Badge>
                          {activeLesson.quiz_score_percent !== null ? (
                            <Badge tone="success">
                              Điểm cao nhất: {activeLesson.quiz_score_percent}%
                            </Badge>
                          ) : null}
                        </div>
                      </div>

                      {quizResult ? (
                        <div
                          className={cn(
                            "flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-sm",
                            quizResult.passed
                              ? "border-success/30 bg-success-soft text-success"
                              : "border-danger/30 bg-danger-soft text-danger",
                          )}
                        >
                          <div>
                            <p className="font-semibold">
                              Kết quả: {quizResult.correct}/{quizResult.total} câu đúng (
                              {quizResult.score}%)
                            </p>
                            <p className="mt-0.5 text-xs">
                              {quizResult.passed
                                ? "Đạt yêu cầu! Bạn đã mở khóa bài học tiếp theo."
                                : `Chưa đạt mức ${quizResult.passing_score}%. Hãy xem giải thích bên dưới và làm lại.`}
                            </p>
                          </div>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setQuizAnswers({});
                              setQuizResult(null);
                            }}
                          >
                            Làm lại bài test
                          </Button>
                        </div>
                      ) : null}

                      <div className="flex flex-col gap-4">
                        {activeLesson.quiz_questions.map((q, qIdx) => {
                          const picked = quizAnswers[q.id] ?? [];
                          const resultItem = quizResult?.items.find(
                            (it) => it.question_id === q.id,
                          );
                          const isMulti = q.max_select > 1;

                          return (
                            <div
                              key={q.id}
                              className="rounded-xl border border-line bg-surface/40 p-4"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <p className="text-sm font-semibold leading-relaxed text-brand-900">
                                  Câu {qIdx + 1}. {q.question}
                                </p>
                                <Badge tone={isMulti ? "accent" : "muted"}>
                                  {isMulti ? `Chọn ${q.max_select} đáp án` : "Chọn 1 đáp án"}
                                </Badge>
                              </div>

                              <div className="mt-3 flex flex-col gap-2">
                                {q.options.map((opt) => {
                                  const checked = resultItem
                                    ? resultItem.selected.includes(opt.label)
                                    : picked.includes(opt.label);
                                  const isRight = resultItem
                                    ? resultItem.correct_answers.includes(opt.label)
                                    : false;

                                  return (
                                    <label
                                      key={opt.label}
                                      className={cn(
                                        "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm transition-colors",
                                        resultItem
                                          ? isRight
                                            ? "border-success bg-success-soft text-brand-900"
                                            : checked
                                              ? "border-danger bg-danger-soft text-brand-900"
                                              : "border-line bg-white text-muted"
                                          : checked
                                            ? "border-brand-600 bg-brand-50 text-brand-900"
                                            : "border-line bg-white hover:border-brand-300",
                                      )}
                                    >
                                      <input
                                        type={isMulti ? "checkbox" : "radio"}
                                        name={`course-q-${q.id}`}
                                        checked={checked}
                                        disabled={Boolean(quizResult)}
                                        onChange={() =>
                                          toggleQuizChoice(q.id, opt.label, q.max_select)
                                        }
                                        className="mt-1 accent-brand-700"
                                      />
                                      <span>
                                        <strong className="mr-1">{opt.label}.</strong>
                                        {opt.text}
                                      </span>
                                    </label>
                                  );
                                })}
                              </div>

                              {resultItem?.explanation ? (
                                <div className="mt-3 border-t border-line pt-3 text-xs text-muted">
                                  <strong className="text-brand-900">Giải thích:</strong>
                                  <div className="mt-1">
                                    <Markdown>{resultItem.explanation}</Markdown>
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>

                      {!quizResult ? (
                        <div className="flex justify-end pt-2">
                          <Button onClick={handleSubmitQuiz} disabled={quizSubmitting}>
                            {quizSubmitting ? "Đang chấm bài..." : "Nộp bài kiểm tra"}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  )}
                </Card>

                {/* Lesson Footer Navigation */}
                <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={activeIndex <= 0}
                    onClick={() => {
                      if (activeIndex > 0) {
                        selectLesson(flatLessons[activeIndex - 1].lesson);
                      }
                    }}
                  >
                    ← Bài trước
                  </Button>

                  <div className="flex flex-wrap items-center gap-3">
                    {needWatchGate ? (
                      <span className="text-xs font-medium text-accent">
                        Cần xem/nghe ≥ {course.min_watch_percent}% (hiện {currentWatchPct}%)
                      </span>
                    ) : null}
                    <Button
                      size="sm"
                      disabled={
                        completing ||
                        needWatchGate ||
                        (activeLesson.lesson_type === "quiz" && !activeLesson.completed)
                      }
                      onClick={handleCompleteAndNext}
                    >
                      {completing
                        ? "Đang lưu..."
                        : activeLesson.lesson_type === "quiz" && !activeLesson.completed
                          ? `Nộp bài đạt ≥ ${activeLesson.passing_score}% để tiếp tục`
                          : activeIndex + 1 < flatLessons.length
                            ? activeLesson.completed
                              ? "Sang bài tiếp theo →"
                              : "Hoàn thành & Sang bài tiếp theo →"
                            : activeLesson.completed
                              ? "🎉 Đã hoàn thành khóa học"
                              : "Hoàn thành khóa học ✓"}
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </section>

        {/* RIGHT SIDEBAR: INTEGRATED RAG CHATBOT (KEPT MOUNTED WHEN COLLAPSED) */}
        <aside
          className={cn(
            "shrink-0 overflow-hidden border-l border-line bg-white transition-all duration-200",
            rightOpen ? "w-96 opacity-100" : "w-0 border-l-0 opacity-0",
          )}
        >
          <div className="h-full w-96">
            <RagChatPanel
              lessonTitle={activeLesson?.title}
              externalPrompt={ragPrompt}
              onClose={() => setRightOpen(false)}
            />
          </div>
        </aside>
      </div>
    </div>
  );
}
