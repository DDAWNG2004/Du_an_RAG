"use client";

import { useCallback, useEffect, useState, type ChangeEvent } from "react";

import { Markdown } from "@/components/Markdown";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  Label,
  Modal,
  Select,
  Spinner,
  Textarea,
} from "@/components/ui";
import { apiRequest, uploadCourseMedia } from "@/lib/api";
import type {
  CourseAdminDetail,
  CourseLessonAdmin,
  CourseLessonType,
  CourseLessonUpsertInput,
  CourseList,
  CourseMediaSource,
  CourseSummary,
  QuizTestQuestionAdmin,
} from "@/lib/types";

const OPTION_LETTERS = "ABCDEFGHIJKLMNO";

function makeEmptyQuestion(): QuizTestQuestionAdmin {
  return {
    question: "",
    domain: null,
    options: [
      { label: "A", text: "" },
      { label: "B", text: "" },
      { label: "C", text: "" },
      { label: "D", text: "" },
    ],
    correct_answers: ["A"],
    explanation: "",
  };
}

function relabelOptions(
  question: QuizTestQuestionAdmin,
): Pick<QuizTestQuestionAdmin, "options" | "correct_answers"> {
  const oldToNew = new Map<string, string>();
  const options = question.options.map((opt, idx) => {
    const label = OPTION_LETTERS[idx] ?? `OPT${idx + 1}`;
    oldToNew.set(opt.label, label);
    return { ...opt, label };
  });
  const correct_answers = Array.from(
    new Set(
      question.correct_answers
        .map((ans) => oldToNew.get(ans))
        .filter((item): item is string => Boolean(item)),
    ),
  );
  return {
    options,
    correct_answers:
      correct_answers.length > 0 ? correct_answers : options[0] ? [options[0].label] : [],
  };
}

interface AdminCoursesTabProps {
  onCountChange?: (count: number) => void;
}

export function AdminCoursesTab({ onCountChange }: AdminCoursesTabProps) {
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Selected course detail for 3-level editing
  const [activeCourse, setActiveCourse] = useState<CourseAdminDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Create course modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newPublished, setNewPublished] = useState(true);
  const [newSequential, setNewSequential] = useState(true);
  const [newRequireWatch, setNewRequireWatch] = useState(true);
  const [newMinWatch, setNewMinWatch] = useState(80);
  const [creatingCourse, setCreatingCourse] = useState(false);

  // Course settings form (for activeCourse)
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editThumb, setEditThumb] = useState("");
  const [editPublished, setEditPublished] = useState(true);
  const [editSequential, setEditSequential] = useState(true);
  const [editRequireWatch, setEditRequireWatch] = useState(true);
  const [editMinWatch, setEditMinWatch] = useState(80);
  const [savingSettings, setSavingSettings] = useState(false);
  const [uploadingThumb, setUploadingThumb] = useState(false);

  // Add Module / Add Section inputs
  const [newModuleTitle, setNewModuleTitle] = useState("");
  const [addingModule, setAddingModule] = useState(false);
  const [sectionInputs, setSectionInputs] = useState<Record<string, string>>({});
  const [addingSectionModId, setAddingSectionModId] = useState<string | null>(null);

  // Rename Module / Section modal
  const [renameTarget, setRenameTarget] = useState<{
    kind: "module" | "section";
    id: string;
    title: string;
  } | null>(null);
  const [renameBusy, setRenameBusy] = useState(false);

  // Delete confirmations
  const [deleteTarget, setDeleteTarget] = useState<{
    kind: "course" | "module" | "section" | "lesson";
    id: string;
    title: string;
  } | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  // Lesson Editor Modal (Create or Edit)
  const [lessonModalOpen, setLessonModalOpen] = useState(false);
  const [lessonSectionId, setLessonSectionId] = useState<string | null>(null);
  const [editingLessonId, setEditingLessonId] = useState<string | null>(null);
  const [lessonTitle, setLessonTitle] = useState("");
  const [lessonType, setLessonType] = useState<CourseLessonType>("content");
  const [lessonDuration, setLessonDuration] = useState("");
  const [videoSource, setVideoSource] = useState<CourseMediaSource>("none");
  const [videoUrl, setVideoUrl] = useState("");
  const [audioSource, setAudioSource] = useState<CourseMediaSource>("none");
  const [audioUrl, setAudioUrl] = useState("");
  const [contentMarkdown, setContentMarkdown] = useState("");
  const [passingScore, setPassingScore] = useState(70);
  const [quizQuestions, setQuizQuestions] = useState<QuizTestQuestionAdmin[]>([
    makeEmptyQuestion(),
  ]);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const [uploadingInlineImage, setUploadingInlineImage] = useState(false);
  const [showImageUrlBox, setShowImageUrlBox] = useState(false);
  const [inlineImageUrl, setInlineImageUrl] = useState("");
  const [inlineImageAlt, setInlineImageAlt] = useState("");
  const [markdownPreview, setMarkdownPreview] = useState(false);
  const [lessonError, setLessonError] = useState<string | null>(null);
  const [savingLesson, setSavingLesson] = useState(false);

  const syncSettingsFromCourse = (detail: CourseAdminDetail) => {
    setEditTitle(detail.title);
    setEditDesc(detail.description ?? "");
    setEditThumb(detail.thumbnail_url ?? "");
    setEditPublished(detail.is_published);
    setEditSequential(detail.require_sequential);
    setEditRequireWatch(detail.require_media_watch);
    setEditMinWatch(detail.min_watch_percent);
  };

  const fetchCourses = useCallback(async () => {
    try {
      const data = await apiRequest<CourseList>("/admin/courses");
      setCourses(data.items);
      onCountChange?.(data.total);
      setListError(null);
    } catch (caught: unknown) {
      setListError(caught instanceof Error ? caught.message : "Không tải được danh sách khóa học.");
    } finally {
      setLoadingList(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    let ignore = false;
    apiRequest<CourseList>("/admin/courses")
      .then((data) => {
        if (ignore) return;
        setCourses(data.items);
        onCountChange?.(data.total);
        setListError(null);
      })
      .catch((caught: unknown) => {
        if (ignore) return;
        setListError(caught instanceof Error ? caught.message : "Không tải được danh sách khóa học.");
      })
      .finally(() => {
        if (!ignore) setLoadingList(false);
      });
    return () => {
      ignore = true;
    };
  }, [onCountChange]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4500);
    return () => clearTimeout(t);
  }, [notice]);

  const openCourseDetail = async (courseId: string) => {
    setLoadingDetail(true);
    setListError(null);
    try {
      const detail = await apiRequest<CourseAdminDetail>(`/admin/courses/${courseId}`);
      setActiveCourse(detail);
      syncSettingsFromCourse(detail);
    } catch (caught: unknown) {
      setListError(caught instanceof Error ? caught.message : "Không tải được chi tiết khóa học.");
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleCreateCourse = async () => {
    const title = newTitle.trim();
    if (!title) {
      setListError("Vui lòng nhập tên khóa học.");
      return;
    }
    setCreatingCourse(true);
    try {
      const detail = await apiRequest<CourseAdminDetail>("/admin/courses", {
        method: "POST",
        body: {
          title,
          description: newDesc.trim() || null,
          is_published: newPublished,
          require_sequential: newSequential,
          require_media_watch: newRequireWatch,
          min_watch_percent: Math.max(1, Math.min(100, Math.round(newMinWatch))),
        },
      });
      setCreateOpen(false);
      setNewTitle("");
      setNewDesc("");
      setActiveCourse(detail);
      syncSettingsFromCourse(detail);
      setNotice("Đã tạo khóa học mới thành công.");
      await fetchCourses();
    } catch (caught: unknown) {
      setListError(caught instanceof Error ? caught.message : "Không tạo được khóa học.");
    } finally {
      setCreatingCourse(false);
    }
  };

  const handleSaveSettings = async () => {
    if (!activeCourse) return;
    const title = editTitle.trim();
    if (!title) {
      setListError("Tên khóa học không được để trống.");
      return;
    }
    const clampedMin = Math.max(1, Math.min(100, Math.round(Number(editMinWatch) || 80)));
    setSavingSettings(true);
    setListError(null);
    try {
      const updated = await apiRequest<CourseAdminDetail>(`/admin/courses/${activeCourse.id}`, {
        method: "PATCH",
        body: {
          title,
          description: editDesc.trim() || null,
          thumbnail_url: editThumb.trim() || null,
          is_published: editPublished,
          require_sequential: editSequential,
          require_media_watch: editRequireWatch,
          min_watch_percent: clampedMin,
        },
      });
      setActiveCourse(updated);
      syncSettingsFromCourse(updated);
      setNotice("Đã lưu cài đặt khóa học.");
      await fetchCourses();
    } catch (caught: unknown) {
      setListError(caught instanceof Error ? caught.message : "Không lưu được cài đặt khóa học.");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleUploadThumb = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUploadingThumb(true);
    try {
      const res = await uploadCourseMedia(file);
      setEditThumb(res.url);
      setNotice("Đã tải ảnh bìa lên thành công. Hãy bấm Lưu cài đặt khóa học.");
    } catch (caught: unknown) {
      setListError(caught instanceof Error ? caught.message : "Tải ảnh bìa thất bại.");
    } finally {
      setUploadingThumb(false);
    }
  };

  const handleAddModule = async () => {
    if (!activeCourse) return;
    const title = newModuleTitle.trim();
    if (!title) return;
    setAddingModule(true);
    try {
      const updated = await apiRequest<CourseAdminDetail>(
        `/admin/courses/${activeCourse.id}/modules`,
        { method: "POST", body: { title } },
      );
      setActiveCourse(updated);
      setNewModuleTitle("");
      setNotice(`Đã thêm Module "${title}".`);
      await fetchCourses();
    } catch (caught: unknown) {
      setListError(caught instanceof Error ? caught.message : "Không thêm được Module.");
    } finally {
      setAddingModule(false);
    }
  };

  const handleAddSection = async (moduleId: string) => {
    const title = (sectionInputs[moduleId] ?? "").trim();
    if (!title) return;
    setAddingSectionModId(moduleId);
    try {
      const updated = await apiRequest<CourseAdminDetail>(
        `/admin/courses/modules/${moduleId}/sections`,
        { method: "POST", body: { title } },
      );
      setActiveCourse(updated);
      setSectionInputs((prev) => ({ ...prev, [moduleId]: "" }));
      setNotice(`Đã thêm phần "${title}".`);
      await fetchCourses();
    } catch (caught: unknown) {
      setListError(caught instanceof Error ? caught.message : "Không thêm được Phần học.");
    } finally {
      setAddingSectionModId(null);
    }
  };

  const handleConfirmRename = async () => {
    if (!renameTarget) return;
    const title = renameTarget.title.trim();
    if (!title) return;
    setRenameBusy(true);
    try {
      const path =
        renameTarget.kind === "module"
          ? `/admin/courses/modules/${renameTarget.id}`
          : `/admin/courses/sections/${renameTarget.id}`;
      const updated = await apiRequest<CourseAdminDetail>(path, {
        method: "PATCH",
        body: { title },
      });
      setActiveCourse(updated);
      setRenameTarget(null);
      setNotice("Đã đổi tên thành công.");
    } catch (caught: unknown) {
      setListError(caught instanceof Error ? caught.message : "Không đổi tên được.");
    } finally {
      setRenameBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeletingBusy(true);
    try {
      if (deleteTarget.kind === "course") {
        await apiRequest(`/admin/courses/${deleteTarget.id}`, { method: "DELETE" });
        if (activeCourse?.id === deleteTarget.id) {
          setActiveCourse(null);
        }
        setNotice("Đã xóa khóa học.");
      } else {
        const path =
          deleteTarget.kind === "module"
            ? `/admin/courses/modules/${deleteTarget.id}`
            : deleteTarget.kind === "section"
              ? `/admin/courses/sections/${deleteTarget.id}`
              : `/admin/courses/lessons/${deleteTarget.id}`;
        const updated = await apiRequest<CourseAdminDetail>(path, { method: "DELETE" });
        setActiveCourse(updated);
        setNotice("Đã xóa thành công.");
      }
      setDeleteTarget(null);
      await fetchCourses();
    } catch (caught: unknown) {
      setListError(caught instanceof Error ? caught.message : "Không xóa được.");
      setDeleteTarget(null);
    } finally {
      setDeletingBusy(false);
    }
  };

  // -- Lesson Editor Helpers -------------------------------------------------

  const openCreateLesson = (sectionId: string) => {
    setLessonSectionId(sectionId);
    setEditingLessonId(null);
    setLessonTitle("");
    setLessonType("content");
    setLessonDuration("10 phút");
    setVideoSource("none");
    setVideoUrl("");
    setAudioSource("none");
    setAudioUrl("");
    setContentMarkdown("");
    setPassingScore(70);
    setQuizQuestions([makeEmptyQuestion()]);
    setShowImageUrlBox(false);
    setInlineImageUrl("");
    setInlineImageAlt("");
    setMarkdownPreview(false);
    setLessonError(null);
    setLessonModalOpen(true);
  };

  const openEditLesson = (lesson: CourseLessonAdmin) => {
    setLessonSectionId(lesson.section_id);
    setEditingLessonId(lesson.id);
    setLessonTitle(lesson.title);
    setLessonType(lesson.lesson_type);
    setLessonDuration(lesson.duration_label ?? "");
    setVideoSource(lesson.video_source);
    setVideoUrl(lesson.video_url ?? "");
    setAudioSource(lesson.audio_source);
    setAudioUrl(lesson.audio_url ?? "");
    setContentMarkdown(lesson.content_markdown ?? "");
    setPassingScore(lesson.passing_score);
    setQuizQuestions(
      lesson.quiz_questions.length > 0 ? lesson.quiz_questions : [makeEmptyQuestion()],
    );
    setShowImageUrlBox(false);
    setInlineImageUrl("");
    setInlineImageAlt("");
    setMarkdownPreview(false);
    setLessonError(null);
    setLessonModalOpen(true);
  };

  const insertMarkdownSnippet = (snippet: string) => {
    const textarea = document.getElementById(
      "lesson-markdown-input",
    ) as HTMLTextAreaElement | null;
    if (!textarea) {
      setContentMarkdown((prev) => (prev ? `${prev}\n\n${snippet}\n` : `${snippet}\n`));
      return;
    }
    const start = textarea.selectionStart ?? contentMarkdown.length;
    const end = textarea.selectionEnd ?? contentMarkdown.length;
    setContentMarkdown((prev) => {
      const before = prev.slice(0, start);
      const after = prev.slice(end);
      const prefix = before && !before.endsWith("\n") ? "\n\n" : "";
      const suffix = after && !after.startsWith("\n") ? "\n\n" : "\n";
      return `${before}${prefix}${snippet}${suffix}${after}`;
    });
  };

  const handleUploadInlineImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setLessonError(null);
    setUploadingInlineImage(true);
    try {
      const res = await uploadCourseMedia(file);
      const cleanAlt = file.name.replace(/\.[^.]+$/, "");
      insertMarkdownSnippet(`![${cleanAlt}](${res.url})`);
    } catch (caught: unknown) {
      setLessonError(caught instanceof Error ? caught.message : "Tải hình ảnh thất bại.");
    } finally {
      setUploadingInlineImage(false);
    }
  };

  const handleInsertImageUrl = () => {
    const url = inlineImageUrl.trim();
    if (!url) return;
    const alt = inlineImageAlt.trim() || "Hình minh họa";
    insertMarkdownSnippet(`![${alt}](${url})`);
    setInlineImageUrl("");
    setInlineImageAlt("");
    setShowImageUrlBox(false);
  };

  const handleUploadLessonMedia = async (
    kind: "video" | "audio",
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setLessonError(null);
    if (kind === "video") setUploadingVideo(true);
    else setUploadingAudio(true);
    try {
      const res = await uploadCourseMedia(file);
      if (kind === "video") {
        setVideoSource("upload");
        setVideoUrl(res.url);
      } else {
        setAudioSource("upload");
        setAudioUrl(res.url);
      }
    } catch (caught: unknown) {
      setLessonError(caught instanceof Error ? caught.message : "Tải tệp lên thất bại.");
    } finally {
      if (kind === "video") setUploadingVideo(false);
      else setUploadingAudio(false);
    }
  };

  const updateQuizQuestion = (
    idx: number,
    updater: (q: QuizTestQuestionAdmin) => QuizTestQuestionAdmin,
  ) => {
    setQuizQuestions((prev) => prev.map((q, i) => (i === idx ? updater(q) : q)));
  };

  const handleSaveLesson = async () => {
    const title = lessonTitle.trim();
    if (!title) {
      setLessonError("Vui lòng nhập tiêu đề bài học.");
      return;
    }

    let cleanedQuestions: QuizTestQuestionAdmin[] = [];
    if (lessonType === "quiz") {
      if (quizQuestions.length === 0) {
        setLessonError("Bài test cần ít nhất 1 câu hỏi.");
        return;
      }
      for (let i = 0; i < quizQuestions.length; i += 1) {
        const q = quizQuestions[i];
        if (!q.question.trim()) {
          setLessonError(`Câu hỏi số ${i + 1} chưa có nội dung.`);
          return;
        }
        if (q.options.length < 2) {
          setLessonError(`Câu hỏi số ${i + 1} cần tối thiểu 2 phương án.`);
          return;
        }
        for (const opt of q.options) {
          if (!opt.text.trim()) {
            setLessonError(`Phương án ${opt.label} của câu ${i + 1} đang để trống.`);
            return;
          }
        }
        if (q.correct_answers.length === 0) {
          setLessonError(`Câu hỏi số ${i + 1} phải chọn ít nhất 1 đáp án đúng.`);
          return;
        }
      }
      cleanedQuestions = quizQuestions.map((q) => ({
        id: q.id,
        question: q.question.trim(),
        domain: q.domain?.trim() || null,
        options: q.options.map((o) => ({ label: o.label, text: o.text.trim() })),
        correct_answers: q.correct_answers,
        explanation: q.explanation?.trim() || null,
      }));
    } else {
      if (videoSource !== "none" && !videoUrl.trim()) {
        setLessonError("Vui lòng tải tệp Video hoặc nhập đường dẫn Video.");
        return;
      }
      if (audioSource !== "none" && !audioUrl.trim()) {
        setLessonError("Vui lòng tải tệp Âm thanh hoặc nhập đường dẫn Âm thanh.");
        return;
      }
    }

    const payload: CourseLessonUpsertInput = {
      title,
      lesson_type: lessonType,
      duration_label: lessonDuration.trim() || null,
      video_source: lessonType === "content" ? videoSource : "none",
      video_url: lessonType === "content" && videoSource !== "none" ? videoUrl.trim() : null,
      audio_source: lessonType === "content" ? audioSource : "none",
      audio_url: lessonType === "content" && audioSource !== "none" ? audioUrl.trim() : null,
      content_markdown: lessonType === "content" ? contentMarkdown : null,
      quiz_questions: cleanedQuestions,
      passing_score: Math.max(1, Math.min(100, Math.round(Number(passingScore) || 70))),
    };

    setSavingLesson(true);
    setLessonError(null);
    try {
      let updated: CourseAdminDetail;
      if (editingLessonId) {
        updated = await apiRequest<CourseAdminDetail>(
          `/admin/courses/lessons/${editingLessonId}`,
          { method: "PATCH", body: payload },
        );
        setNotice("Đã cập nhật bài học.");
      } else if (lessonSectionId) {
        updated = await apiRequest<CourseAdminDetail>(
          `/admin/courses/sections/${lessonSectionId}/lessons`,
          { method: "POST", body: payload },
        );
        setNotice("Đã thêm bài học mới.");
      } else {
        return;
      }
      setActiveCourse(updated);
      setLessonModalOpen(false);
      await fetchCourses();
    } catch (caught: unknown) {
      setLessonError(caught instanceof Error ? caught.message : "Không lưu được bài học.");
    } finally {
      setSavingLesson(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {notice ? (
        <p role="status" className="rounded-lg bg-success-soft px-4 py-2.5 text-sm text-success">
          {notice}
        </p>
      ) : null}
      {listError ? <ErrorState message={listError} onRetry={() => void fetchCourses()} /> : null}

      {/* VIEW 1: COURSE LIST */}
      {!activeCourse ? (
        <div className="flex flex-col gap-4">
          <Card className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-brand-900">
                Quản lý Khóa học (Coursera-style)
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Tạo khóa học theo cấu trúc 3 tầng: Module → Phần có đề mục → Bài học (Video, Âm
                thanh, Đoạn văn hoặc Bài test tự tạo), kèm tùy chỉnh khóa tuần tự và % xem
                Video/Audio.
              </p>
            </div>
            <Button
              size="sm"
              onClick={() => {
                setNewTitle("");
                setNewDesc("");
                setNewPublished(true);
                setNewSequential(true);
                setNewRequireWatch(true);
                setNewMinWatch(80);
                setCreateOpen(true);
              }}
            >
              + Tạo khóa học mới
            </Button>
          </Card>

          {loadingList || loadingDetail ? (
            <div className="flex justify-center py-12">
              <Spinner label="Đang tải danh sách khóa học..." />
            </div>
          ) : courses.length === 0 ? (
            <EmptyState
              title="Chưa có khóa học nào"
              description="Hãy tạo khóa học đầu tiên để bắt đầu thêm Module, Phần học và Bài giảng."
              action={
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  + Tạo khóa học mới
                </Button>
              }
            />
          ) : (
            <ul className="grid gap-3">
              {courses.map((course) => (
                <li key={course.id}>
                  <Card className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-brand-900">{course.title}</h3>
                        <Badge tone={course.is_published ? "success" : "muted"}>
                          {course.is_published ? "Công khai" : "Bản nháp"}
                        </Badge>
                        <Badge tone="brand">
                          {course.module_count} Module · {course.lesson_count} bài
                        </Badge>
                        {course.require_sequential ? (
                          <Badge tone="accent">Học tuần tự</Badge>
                        ) : null}
                        {course.require_media_watch ? (
                          <Badge tone="muted">Xem ≥ {course.min_watch_percent}%</Badge>
                        ) : null}
                      </div>
                      {course.description ? (
                        <p className="mt-1 line-clamp-2 text-sm text-muted">{course.description}</p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void openCourseDetail(course.id)}
                      >
                        Biên tập &amp; Cài đặt
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setDeleteTarget({ kind: "course", id: course.id, title: course.title })
                        }
                      >
                        <span className="text-danger">Xóa</span>
                      </Button>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        /* VIEW 2: COURSE BUILDER (SETTINGS + 3-LEVEL TREE) */
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="secondary" size="sm" onClick={() => setActiveCourse(null)}>
              ← Danh sách khóa học
            </Button>
          </div>

          <div className="grid gap-5 lg:grid-cols-12">
            {/* LEFT: COURSE SETTINGS */}
            <div className="flex flex-col gap-4 lg:col-span-4">
              <Card className="flex flex-col gap-3.5">
                <h3 className="border-b border-line pb-2 text-sm font-bold text-brand-900">
                  Cài đặt khóa học
                </h3>

                <div>
                  <Label htmlFor="course-edit-title">Tên khóa học *</Label>
                  <Input
                    id="course-edit-title"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                  />
                </div>

                <div>
                  <Label htmlFor="course-edit-desc">Mô tả khóa học</Label>
                  <Textarea
                    id="course-edit-desc"
                    rows={3}
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                  />
                </div>

                <div>
                  <Label htmlFor="course-edit-thumb">Ảnh bìa (URL hoặc tải ảnh lên)</Label>
                  <div className="flex gap-2">
                    <Input
                      id="course-edit-thumb"
                      value={editThumb}
                      onChange={(e) => setEditThumb(e.target.value)}
                      placeholder="https://... hoặc tải tệp ảnh"
                    />
                    <label className="inline-flex shrink-0 cursor-pointer items-center rounded-lg border border-line bg-surface px-3 text-xs font-medium text-brand-900 hover:border-brand-300">
                      {uploadingThumb ? "..." : "Tải ảnh"}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={handleUploadThumb}
                      />
                    </label>
                  </div>
                </div>

                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line bg-surface/50 p-2.5 text-xs">
                  <input
                    type="checkbox"
                    checked={editPublished}
                    onChange={(e) => setEditPublished(e.target.checked)}
                    className="mt-0.5 accent-brand-700"
                  />
                  <div>
                    <p className="font-semibold text-brand-900">Công khai khóa học</p>
                    <p className="text-muted">Hiển thị khóa học trong trang Khóa học của học viên.</p>
                  </div>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line bg-surface/50 p-2.5 text-xs">
                  <input
                    type="checkbox"
                    checked={editSequential}
                    onChange={(e) => setEditSequential(e.target.checked)}
                    className="mt-0.5 accent-brand-700"
                  />
                  <div>
                    <p className="font-semibold text-brand-900">Bắt buộc hoàn thành tuần tự</p>
                    <p className="text-muted">
                      Học viên phải hoàn thành bài liền trước mới mở khóa được bài tiếp theo.
                    </p>
                  </div>
                </label>

                <div className="flex flex-col gap-2.5 rounded-lg border border-line bg-surface/50 p-2.5 text-xs">
                  <label className="flex cursor-pointer items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={editRequireWatch}
                      onChange={(e) => setEditRequireWatch(e.target.checked)}
                      className="mt-0.5 accent-brand-700"
                    />
                    <div>
                      <p className="font-semibold text-brand-900">
                        Bắt buộc xem/nghe đạt ngưỡng Video/Audio
                      </p>
                      <p className="text-muted">
                        Tắt nếu muốn cho học viên tự bấm hoàn thành mà không cần đợi đủ %.
                      </p>
                    </div>
                  </label>
                  {editRequireWatch ? (
                    <div className="flex items-center justify-between gap-2 border-t border-line pt-2">
                      <label htmlFor="min-watch-pct" className="font-medium text-brand-900">
                        Phần trăm tối thiểu (%):
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id="min-watch-pct"
                          type="number"
                          min={1}
                          max={100}
                          value={editMinWatch}
                          onChange={(e) => setEditMinWatch(Number(e.target.value))}
                          className="w-20 rounded-md border border-line bg-white px-2.5 py-1 text-right font-semibold text-brand-900"
                        />
                        <span className="text-muted">%</span>
                      </div>
                    </div>
                  ) : null}
                </div>

                <Button size="sm" onClick={handleSaveSettings} disabled={savingSettings}>
                  {savingSettings ? "Đang lưu..." : "Lưu cài đặt khóa học"}
                </Button>
              </Card>

              {/* ADD MODULE BOX */}
              <Card className="flex flex-col gap-2.5">
                <h3 className="text-sm font-bold text-brand-900">+ Thêm Module mới</h3>
                <Input
                  value={newModuleTitle}
                  onChange={(e) => setNewModuleTitle(e.target.value)}
                  placeholder="Ví dụ: Module 1: Bảo mật IAM & Mạng VPC"
                />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleAddModule}
                  disabled={addingModule || !newModuleTitle.trim()}
                >
                  {addingModule ? "Đang thêm..." : "+ Thêm Module"}
                </Button>
              </Card>
            </div>

            {/* RIGHT: 3-LEVEL CURRICULUM TREE (MODULE -> SECTION -> LESSON) */}
            <div className="flex flex-col gap-4 lg:col-span-8">
              <Card className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
                  <div>
                    <h3 className="text-sm font-bold text-brand-900">
                      Chương trình học (Module → Phần có đề mục → Bài học)
                    </h3>
                    <p className="text-xs text-muted">
                      {activeCourse.module_count} Module · {activeCourse.section_count} Phần ·{" "}
                      {activeCourse.lesson_count} Bài học
                    </p>
                  </div>
                </div>

                {activeCourse.modules.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted">
                    Chưa có Module nào. Hãy thêm Module đầu tiên ở khung bên trái.
                  </p>
                ) : (
                  <div className="flex flex-col gap-4">
                    {activeCourse.modules.map((mod) => (
                      <div
                        key={mod.id}
                        className="rounded-xl border border-line bg-surface/40 p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4 className="text-sm font-bold text-brand-900">{mod.title}</h4>
                          <div className="flex items-center gap-1.5">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setRenameTarget({ kind: "module", id: mod.id, title: mod.title })
                              }
                            >
                              Đổi tên
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setDeleteTarget({ kind: "module", id: mod.id, title: mod.title })
                              }
                            >
                              <span className="text-danger">Xóa Module</span>
                            </Button>
                          </div>
                        </div>

                        {/* Sections inside Module */}
                        <div className="mt-3 flex flex-col gap-3 border-l-2 border-brand-200 pl-3">
                          {mod.sections.map((sec) => (
                            <div
                              key={sec.id}
                              className="rounded-lg border border-line bg-white p-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-bold text-brand-700">
                                    📂 {sec.title}
                                  </span>
                                  <Badge tone="muted">{sec.lessons.length} bài</Badge>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => openCreateLesson(sec.id)}
                                  >
                                    + Thêm bài học
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() =>
                                      setRenameTarget({
                                        kind: "section",
                                        id: sec.id,
                                        title: sec.title,
                                      })
                                    }
                                  >
                                    Sửa tên
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() =>
                                      setDeleteTarget({
                                        kind: "section",
                                        id: sec.id,
                                        title: sec.title,
                                      })
                                    }
                                  >
                                    <span className="text-danger">Xóa</span>
                                  </Button>
                                </div>
                              </div>

                              {sec.lessons.length === 0 ? (
                                <p className="mt-2 text-xs italic text-muted">
                                  Chưa có bài học nào trong phần này.
                                </p>
                              ) : (
                                <ul className="mt-2.5 flex flex-col gap-1.5">
                                  {sec.lessons.map((lesson) => {
                                    const badges: string[] = [];
                                    if (lesson.lesson_type === "quiz") {
                                      badges.push(
                                        `📝 Test (${lesson.quiz_questions.length} câu · đạt ≥ ${lesson.passing_score}%)`,
                                      );
                                    } else {
                                      if (lesson.video_source !== "none") badges.push("🎬 Video");
                                      if (lesson.audio_source !== "none") badges.push("🎧 Âm thanh");
                                      if (badges.length === 0 && lesson.content_markdown?.trim()) {
                                        badges.push("📄 Mô tả nội dung");
                                      }
                                    }
                                    return (
                                      <li
                                        key={lesson.id}
                                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface/40 px-3 py-2 text-xs"
                                      >
                                        <div className="min-w-0 flex-1">
                                          <p className="font-semibold text-brand-900">
                                            {lesson.title}
                                          </p>
                                          <p className="mt-0.5 text-[11px] text-muted">
                                            {badges.join(" · ")}
                                            {lesson.duration_label
                                              ? ` · ${lesson.duration_label}`
                                              : ""}
                                          </p>
                                        </div>
                                        <div className="flex shrink-0 items-center gap-1.5">
                                          <Button
                                            variant="secondary"
                                            size="sm"
                                            onClick={() => openEditLesson(lesson)}
                                          >
                                            Sửa
                                          </Button>
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={() =>
                                              setDeleteTarget({
                                                kind: "lesson",
                                                id: lesson.id,
                                                title: lesson.title,
                                              })
                                            }
                                          >
                                            <span className="text-danger">Xóa</span>
                                          </Button>
                                        </div>
                                      </li>
                                    );
                                  })}
                                </ul>
                              )}
                            </div>
                          ))}

                          {/* Quick Add Section inside this Module */}
                          <div className="flex flex-wrap gap-2 pt-1">
                            <Input
                              value={sectionInputs[mod.id] ?? ""}
                              onChange={(e) =>
                                setSectionInputs((prev) => ({
                                  ...prev,
                                  [mod.id]: e.target.value,
                                }))
                              }
                              placeholder="+ Nhập đề mục Phần mới trong Module này..."
                              className="min-w-0 flex-1 text-xs"
                            />
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={
                                addingSectionModId === mod.id ||
                                !(sectionInputs[mod.id] ?? "").trim()
                              }
                              onClick={() => void handleAddSection(mod.id)}
                            >
                              + Thêm Phần
                            </Button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CREATE NEW COURSE */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Tạo khóa học mới"
        wide
      >
        <div className="flex flex-col gap-3.5">
          <div>
            <Label htmlFor="new-course-title">Tên khóa học *</Label>
            <Input
              id="new-course-title"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Ví dụ: Lộ trình chinh phục AWS SAA-C03 từ cơ bản đến nâng cao"
            />
          </div>
          <div>
            <Label htmlFor="new-course-desc">Mô tả khóa học</Label>
            <Textarea
              id="new-course-desc"
              rows={3}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Giới thiệu nội dung, đối tượng và mục tiêu khóa học..."
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-line p-2.5 text-xs">
              <input
                type="checkbox"
                checked={newPublished}
                onChange={(e) => setNewPublished(e.target.checked)}
                className="accent-brand-700"
              />
              <span className="font-medium text-brand-900">Công khai ngay cho học viên</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-line p-2.5 text-xs">
              <input
                type="checkbox"
                checked={newSequential}
                onChange={(e) => setNewSequential(e.target.checked)}
                className="accent-brand-700"
              />
              <span className="font-medium text-brand-900">Bắt buộc hoàn thành tuần tự</span>
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-3 text-xs">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={newRequireWatch}
                onChange={(e) => setNewRequireWatch(e.target.checked)}
                className="accent-brand-700"
              />
              <span className="font-medium text-brand-900">
                Bắt buộc xem/nghe Video/Audio đạt tối thiểu:
              </span>
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={1}
                max={100}
                disabled={!newRequireWatch}
                value={newMinWatch}
                onChange={(e) => setNewMinWatch(Number(e.target.value))}
                className="w-20 rounded-md border border-line bg-white px-2 py-1 text-right font-semibold disabled:opacity-50"
              />
              <span>%</span>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Hủy
            </Button>
            <Button onClick={handleCreateCourse} disabled={creatingCourse}>
              {creatingCourse ? "Đang tạo..." : "Tạo khóa học"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* MODAL: RENAME MODULE / SECTION */}
      <Modal
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title={renameTarget?.kind === "module" ? "Đổi tên Module" : "Đổi tên Phần học"}
      >
        {renameTarget ? (
          <div className="flex flex-col gap-4">
            <div>
              <Label htmlFor="rename-course-item">Tiêu đề mới *</Label>
              <Input
                id="rename-course-item"
                value={renameTarget.title}
                onChange={(e) => setRenameTarget({ ...renameTarget, title: e.target.value })}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setRenameTarget(null)}>
                Hủy
              </Button>
              <Button onClick={handleConfirmRename} disabled={renameBusy}>
                {renameBusy ? "Đang lưu..." : "Lưu thay đổi"}
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* MODAL: CREATE / EDIT LESSON (CONTENT OR INLINE QUIZ) */}
      <Modal
        open={lessonModalOpen}
        onClose={() => setLessonModalOpen(false)}
        title={editingLessonId ? "Chỉnh sửa bài học" : "Thêm bài học mới"}
        wide
      >
        <div className="flex max-h-[76vh] flex-col gap-4 overflow-y-auto pr-1">
          {lessonError ? (
            <p className="rounded-lg bg-danger-soft px-3.5 py-2 text-xs text-danger">
              {lessonError}
            </p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <Label htmlFor="lesson-title-input">Tiêu đề bài học *</Label>
              <Input
                id="lesson-title-input"
                value={lessonTitle}
                onChange={(e) => setLessonTitle(e.target.value)}
                placeholder="Ví dụ: Bài 1.1: Kiến trúc IAM Roles & Policies"
              />
            </div>
            <div>
              <Label htmlFor="lesson-duration-input">Thời lượng hiển thị</Label>
              <Input
                id="lesson-duration-input"
                value={lessonDuration}
                onChange={(e) => setLessonDuration(e.target.value)}
                placeholder="VD: 12 phút"
              />
            </div>
          </div>

          <div>
            <Label htmlFor="lesson-type-select">Loại bài học</Label>
            <Select
              id="lesson-type-select"
              value={lessonType}
              onChange={(e) => setLessonType(e.target.value as CourseLessonType)}
            >
              <option value="content">
                📘 Bài học nội dung (Video, Âm thanh &amp; Mô tả nội dung)
              </option>
              <option value="quiz">
                📝 Bài test trắc nghiệm (Tự soạn câu hỏi trực tiếp trong khóa học)
              </option>
            </Select>
          </div>

          {lessonType === "content" ? (
            <div className="flex flex-col gap-4">
              {/* VIDEO ATTACHMENT */}
              <div className="rounded-xl border border-line bg-surface/40 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-brand-900">🎬 Video bài giảng</span>
                  <Select
                    value={videoSource}
                    onChange={(e) => setVideoSource(e.target.value as CourseMediaSource)}
                    className="w-52 text-xs"
                  >
                    <option value="none">Không đính kèm Video</option>
                    <option value="url">Dán link (YouTube / URL MP4)</option>
                    <option value="upload">Tải tệp Video (MP4/WebM) lên</option>
                  </Select>
                </div>
                {videoSource === "url" ? (
                  <div className="mt-2.5">
                    <Input
                      value={videoUrl}
                      onChange={(e) => setVideoUrl(e.target.value)}
                      placeholder="https://www.youtube.com/watch?v=... hoặc link .mp4 trực tiếp"
                    />
                  </div>
                ) : videoSource === "upload" ? (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <Input
                      value={videoUrl}
                      onChange={(e) => setVideoUrl(e.target.value)}
                      placeholder="Chưa có tệp video nào được tải lên..."
                      className="min-w-0 flex-1"
                    />
                    <label className="inline-flex h-10 shrink-0 cursor-pointer items-center rounded-lg bg-brand-700 px-3.5 text-xs font-medium text-white hover:bg-brand-600">
                      {uploadingVideo ? "Đang tải lên..." : "Chọn tệp Video"}
                      <input
                        type="file"
                        accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v"
                        className="hidden"
                        onChange={(e) => void handleUploadLessonMedia("video", e)}
                      />
                    </label>
                  </div>
                ) : null}
              </div>

              {/* AUDIO ATTACHMENT */}
              <div className="rounded-xl border border-line bg-surface/40 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-brand-900">🎧 Tệp âm thanh (Audio)</span>
                  <Select
                    value={audioSource}
                    onChange={(e) => setAudioSource(e.target.value as CourseMediaSource)}
                    className="w-52 text-xs"
                  >
                    <option value="none">Không đính kèm Âm thanh</option>
                    <option value="upload">Tải tệp Âm thanh (MP3/WAV) lên</option>
                    <option value="url">Dán link URL Âm thanh</option>
                  </Select>
                </div>
                {audioSource === "url" ? (
                  <div className="mt-2.5">
                    <Input
                      value={audioUrl}
                      onChange={(e) => setAudioUrl(e.target.value)}
                      placeholder="https://.../podcast.mp3"
                    />
                  </div>
                ) : audioSource === "upload" ? (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <Input
                      value={audioUrl}
                      onChange={(e) => setAudioUrl(e.target.value)}
                      placeholder="Chưa có tệp âm thanh nào được tải lên..."
                      className="min-w-0 flex-1"
                    />
                    <label className="inline-flex h-10 shrink-0 cursor-pointer items-center rounded-lg bg-brand-700 px-3.5 text-xs font-medium text-white hover:bg-brand-600">
                      {uploadingAudio ? "Đang tải lên..." : "Chọn tệp Âm thanh"}
                      <input
                        type="file"
                        accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac"
                        className="hidden"
                        onChange={(e) => void handleUploadLessonMedia("audio", e)}
                      />
                    </label>
                  </div>
                ) : null}
              </div>

              {/* INTEGRATED MARKDOWN TEXT WITH IMAGE INSERT */}
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor="lesson-markdown-input">
                    📄 Mô tả nội dung (hỗ trợ hình ảnh, bảng, code)
                  </Label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-line bg-white px-2.5 text-xs font-medium text-brand-800 hover:border-brand-300 hover:bg-brand-50">
                      {uploadingInlineImage ? "Đang tải ảnh..." : "🖼️ Tải ảnh chèn vào bài"}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => void handleUploadInlineImage(e)}
                      />
                    </label>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setShowImageUrlBox((v) => !v)}
                    >
                      🔗 Chèn link ảnh
                    </Button>
                    <Button
                      variant={markdownPreview ? "primary" : "secondary"}
                      size="sm"
                      onClick={() => setMarkdownPreview((v) => !v)}
                    >
                      {markdownPreview ? "Quay lại soạn thảo" : "Xem trước"}
                    </Button>
                  </div>
                </div>

                {showImageUrlBox ? (
                  <div className="grid gap-2 rounded-lg border border-line bg-surface/50 p-2.5 sm:grid-cols-12">
                    <div className="sm:col-span-6">
                      <Input
                        value={inlineImageUrl}
                        onChange={(e) => setInlineImageUrl(e.target.value)}
                        placeholder="Dán link ảnh (https://...)"
                        className="text-xs"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <Input
                        value={inlineImageAlt}
                        onChange={(e) => setInlineImageAlt(e.target.value)}
                        placeholder="Chú thích ảnh (tùy chọn)"
                        className="text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Button
                        size="sm"
                        className="w-full"
                        onClick={handleInsertImageUrl}
                        disabled={!inlineImageUrl.trim()}
                      >
                        Chèn ảnh
                      </Button>
                    </div>
                  </div>
                ) : null}

                {markdownPreview ? (
                  <div className="min-h-44 rounded-xl border border-line bg-white p-4">
                    {contentMarkdown.trim() ? (
                      <Markdown>{contentMarkdown}</Markdown>
                    ) : (
                      <p className="text-xs italic text-muted">Chưa có nội dung để xem trước.</p>
                    )}
                  </div>
                ) : (
                  <Textarea
                    id="lesson-markdown-input"
                    rows={8}
                    value={contentMarkdown}
                    onChange={(e) => setContentMarkdown(e.target.value)}
                    placeholder="Nhập mô tả nội dung bài học, bấm nút Tải ảnh chèn vào bài hoặc Chèn link ảnh để thêm hình minh họa trực tiếp..."
                  />
                )}
              </div>
            </div>
          ) : (
            /* INLINE QUIZ BUILDER */
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface/40 p-3.5 text-xs">
                <div>
                  <p className="font-bold text-brand-900">Cài đặt bài kiểm tra của bài học</p>
                  <p className="text-muted">
                    Bài test này lưu riêng trực tiếp trong bài học, độc lập với mục Quản lý bài test.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <label htmlFor="lesson-passing-score" className="font-medium text-brand-900">
                    Điểm tối thiểu để đạt (%):
                  </label>
                  <input
                    id="lesson-passing-score"
                    type="number"
                    min={1}
                    max={100}
                    value={passingScore}
                    onChange={(e) => setPassingScore(Number(e.target.value))}
                    className="w-20 rounded-md border border-line bg-white px-2.5 py-1 text-right font-semibold"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-3">
                {quizQuestions.map((q, qIdx) => (
                  <div
                    key={qIdx}
                    className="flex flex-col gap-3 rounded-xl border border-line bg-surface/30 p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-brand-900">
                        Câu hỏi {qIdx + 1} (tích chọn 1 hoặc nhiều đáp án đúng)
                      </span>
                      {quizQuestions.length > 1 ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setQuizQuestions((prev) => prev.filter((_, idx) => idx !== qIdx))
                          }
                        >
                          <span className="text-danger">Xóa câu</span>
                        </Button>
                      ) : null}
                    </div>

                    <Textarea
                      rows={2}
                      value={q.question}
                      onChange={(e) =>
                        updateQuizQuestion(qIdx, (cur) => ({ ...cur, question: e.target.value }))
                      }
                      placeholder="Nhập nội dung câu hỏi..."
                    />

                    <div className="flex flex-col gap-2">
                      {q.options.map((opt, optIdx) => {
                        const isCorrect = q.correct_answers.includes(opt.label);
                        return (
                          <div key={opt.label} className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={isCorrect}
                              title="Đánh dấu là đáp án đúng"
                              onChange={() =>
                                updateQuizQuestion(qIdx, (cur) => {
                                  const nextCorrect = cur.correct_answers.includes(opt.label)
                                    ? cur.correct_answers.filter((a) => a !== opt.label)
                                    : [...cur.correct_answers, opt.label];
                                  return { ...cur, correct_answers: nextCorrect };
                                })
                              }
                              className="size-4 accent-success"
                            />
                            <span className="w-6 text-center text-xs font-bold text-brand-900">
                              {opt.label}.
                            </span>
                            <Input
                              value={opt.text}
                              onChange={(e) =>
                                updateQuizQuestion(qIdx, (cur) => ({
                                  ...cur,
                                  options: cur.options.map((o, i) =>
                                    i === optIdx ? { ...o, text: e.target.value } : o,
                                  ),
                                }))
                              }
                              placeholder={`Nội dung phương án ${opt.label}...`}
                              className="min-w-0 flex-1 text-xs"
                            />
                            {q.options.length > 2 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  updateQuizQuestion(qIdx, (cur) => {
                                    const removed = {
                                      ...cur,
                                      options: cur.options.filter((_, i) => i !== optIdx),
                                    };
                                    return { ...cur, ...relabelOptions(removed) };
                                  })
                                }
                                className="px-2 text-xs text-danger hover:underline"
                              >
                                ✕
                              </button>
                            ) : null}
                          </div>
                        );
                      })}
                      {q.options.length < OPTION_LETTERS.length ? (
                        <div>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              updateQuizQuestion(qIdx, (cur) => {
                                const nextLabel =
                                  OPTION_LETTERS[cur.options.length] ??
                                  `OPT${cur.options.length + 1}`;
                                return {
                                  ...cur,
                                  options: [...cur.options, { label: nextLabel, text: "" }],
                                };
                              })
                            }
                          >
                            + Thêm phương án ({OPTION_LETTERS[q.options.length]})
                          </Button>
                        </div>
                      ) : null}
                    </div>

                    <Input
                      value={q.explanation ?? ""}
                      onChange={(e) =>
                        updateQuizQuestion(qIdx, (cur) => ({
                          ...cur,
                          explanation: e.target.value,
                        }))
                      }
                      placeholder="Giải thích đáp án (tùy chọn)..."
                      className="text-xs"
                    />
                  </div>
                ))}

                <div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setQuizQuestions((prev) => [...prev, makeEmptyQuestion()])}
                  >
                    + Thêm câu hỏi mới
                  </Button>
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <Button variant="secondary" onClick={() => setLessonModalOpen(false)}>
              Hủy
            </Button>
            <Button
              onClick={handleSaveLesson}
              disabled={savingLesson || uploadingVideo || uploadingAudio}
            >
              {savingLesson ? "Đang lưu..." : editingLessonId ? "Lưu thay đổi" : "Thêm bài học"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* CONFIRM DELETE */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
        busy={deletingBusy}
        title="Xác nhận xóa"
        description={
          deleteTarget
            ? `Bạn có chắc muốn xóa "${deleteTarget.title}"? Thao tác này không thể hoàn tác.`
            : ""
        }
        confirmLabel="Xóa vĩnh viễn"
      />
    </div>
  );
}
