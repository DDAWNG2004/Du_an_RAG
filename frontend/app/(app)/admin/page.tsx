"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type ChangeEvent } from "react";

import { AdminAccountsTab } from "@/components/AdminAccountsTab";
import { AdminCoursesTab } from "@/components/AdminCoursesTab";
import { useAuth } from "@/components/AuthProvider";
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
  PageHeader,
  Select,
  Spinner,
  Textarea,
} from "@/components/ui";
import { apiRequest } from "@/lib/api";
import type {
  AdminStats,
  QuizTestAdminDetail,
  QuizTestList,
  QuizTestQuestionAdmin,
  QuizTestSummary,
  QuizTestUpsertInput,
} from "@/lib/types";

const PERIODS = [7, 30, 90];
const OPTION_LETTERS = "ABCDEFGHIJKLMNO";

const DOMAIN_OPTIONS = [
  { code: "", label: "Tổng hợp / Không phân loại" },
  { code: "Secure", label: "Secure – Thiết kế kiến trúc bảo mật" },
  { code: "Resilient", label: "Resilient – Thiết kế kiến trúc kiên cường" },
  { code: "High-Performing", label: "High-Performing – Thiết kế kiến trúc hiệu năng cao" },
  { code: "Cost-Optimized", label: "Cost-Optimized – Thiết kế kiến trúc tối ưu chi phí" },
];

const SAMPLE_TEST_JSON = {
  title: "Đề thi thử AWS SAA-C03 - Đề mẫu",
  description:
    "Đề kiểm tra kiến trúc AWS gồm cả câu hỏi 1 đáp án và câu hỏi chọn nhiều đáp án (A, B, C, D, E).",
  duration_minutes: 30,
  questions: [
    {
      question:
        "Một công ty muốn lưu trữ dữ liệu sao lưu ít khi truy cập nhưng yêu cầu phải khôi phục được trong vòng vài mili-giây khi cần. Lớp lưu trữ Amazon S3 nào tối ưu chi phí nhất?",
      domain: "Cost-Optimized",
      options: [
        { label: "A", text: "Amazon S3 Standard" },
        { label: "B", text: "Amazon S3 Glacier Instant Retrieval" },
        { label: "C", text: "Amazon S3 Glacier Flexible Retrieval" },
        { label: "D", text: "Amazon S3 Glacier Deep Archive" },
      ],
      correct_answers: ["B"],
      explanation:
        "**S3 Glacier Instant Retrieval** cung cấp chi phí lưu trữ thấp cho dữ liệu hiếm khi truy cập nhưng vẫn đảm bảo thời gian truy xuất trong vài mili-giây.",
    },
    {
      question:
        "Kiến trúc sư giải pháp cần tăng cường bảo mật cho tài khoản AWS Root User. Những hành động nào sau đây là thực hành tốt nhất? (Chọn 2 đáp án)",
      domain: "Secure",
      options: [
        { label: "A", text: "Bật xác thực đa yếu tố (MFA) cho tài khoản Root" },
        { label: "B", text: "Chia sẻ Access Key của tài khoản Root cho nhóm quản trị" },
        { label: "C", text: "Xóa hoặc không tạo Access Key cho tài khoản Root" },
        { label: "D", text: "Dùng tài khoản Root để chạy script CI/CD hằng ngày" },
        { label: "E", text: "Tắt CloudTrail ở Region chính để giảm chi phí" },
      ],
      correct_answers: ["A", "C"],
      explanation:
        "Tài khoản **Root** cần được bật **MFA** (A) và **không sử dụng Access Key** (C).",
    },
  ],
};

function makeEmptyQuestion(): QuizTestQuestionAdmin {
  return {
    question: "",
    domain: "Secure",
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
    const newLabel = OPTION_LETTERS[idx] ?? `OPT${idx + 1}`;
    oldToNew.set(opt.label, newLabel);
    return { label: newLabel, text: opt.text };
  });
  const validLabels = new Set(options.map((o) => o.label));
  const mappedCorrect = question.correct_answers
    .map((ans) => oldToNew.get(ans) ?? ans)
    .filter((ans) => validLabels.has(ans));
  return {
    options,
    correct_answers: mappedCorrect.length > 0 ? mappedCorrect : [options[0]?.label ?? "A"],
  };
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("vi-VN").format(value);
}

function formatPercent(value: number): string {
  return `${(value * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;
}

function formatMs(value: number | null): string {
  if (value === null) {
    return "—";
  }
  return `${formatNumber(Math.round(value))} ms`;
}

function formatUsd(value: number): string {
  return `$${value.toLocaleString("vi-VN", { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`;
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("vi-VN", { dateStyle: "short" }).format(new Date(value));
}

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}

type AdminTab = "stats" | "courses" | "tests" | "accounts";

function AdminPageContent() {
  const { ready, profile, isAdmin, refreshProfile } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawTab = searchParams.get("tab");
  const activeTab: AdminTab =
    rawTab === "stats" || rawTab === "courses" || rawTab === "tests" || rawTab === "accounts"
      ? rawTab
      : "stats";

  const selectTab = (tab: AdminTab) => {
    router.replace(tab === "stats" ? "/admin" : `/admin?tab=${tab}`, { scroll: false });
  };

  const [userCount, setUserCount] = useState<number | null>(null);
  const [courseCount, setCourseCount] = useState<number | null>(null);

  // --- Thống kê vận hành ---
  const [days, setDays] = useState(30);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [loadingStats, setLoadingStats] = useState(true);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [statsReloadKey, setStatsReloadKey] = useState(0);

  // --- Quản lý bài test ---
  const [tests, setTests] = useState<QuizTestSummary[]>([]);
  const [loadingTests, setLoadingTests] = useState(true);
  const [testsError, setTestsError] = useState<string | null>(null);
  const [testsReloadKey, setTestsReloadKey] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  // --- Modal tạo/sửa bài test ---
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [formTitle, setFormTitle] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formDuration, setFormDuration] = useState(30);
  const [formQuestions, setFormQuestions] = useState<QuizTestQuestionAdmin[]>([
    makeEmptyQuestion(),
  ]);
  const [savingTest, setSavingTest] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);

  // --- Modal nhập file JSON ---
  const [importOpen, setImportOpen] = useState(false);
  const [importJsonText, setImportJsonText] = useState("");
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [importDefaultTitle, setImportDefaultTitle] = useState("");
  const [importDefaultDuration, setImportDefaultDuration] = useState(30);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // --- Xóa bài test ---
  const [deletingTest, setDeletingTest] = useState<QuizTestSummary | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const refreshStats = () => {
    setLoadingStats(true);
    setStatsError(null);
    setForbidden(false);
    setStatsReloadKey((value) => value + 1);
  };

  const refreshTests = () => {
    setLoadingTests(true);
    setTestsError(null);
    setTestsReloadKey((value) => value + 1);
  };

  useEffect(() => {
    if (!notice) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!isAdmin) {
      return;
    }
    let ignore = false;
    apiRequest<QuizTestList>("/admin/tests")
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
        const code =
          typeof caught === "object" && caught !== null && "code" in caught
            ? String((caught as { code: unknown }).code)
            : "";
        if (code === "admin_required") {
          setForbidden(true);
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
    return () => {
      ignore = true;
    };
  }, [isAdmin, testsReloadKey]);

  useEffect(() => {
    if (!isAdmin) {
      return;
    }
    let ignore = false;
    apiRequest<AdminStats>(`/admin/stats?days=${days}`)
      .then((data) => {
        if (ignore) {
          return;
        }
        setStats(data);
        setStatsError(null);
        setForbidden(false);
      })
      .catch((caught: unknown) => {
        if (ignore) {
          return;
        }
        const code =
          typeof caught === "object" && caught !== null && "code" in caught
            ? String((caught as { code: unknown }).code)
            : "";
        if (code === "admin_required") {
          setForbidden(true);
          return;
        }
        setStatsError(caught instanceof Error ? caught.message : "Không tải được thống kê.");
      })
      .finally(() => {
        if (!ignore) {
          setLoadingStats(false);
        }
      });
    return () => {
      ignore = true;
    };
  }, [isAdmin, days, statsReloadKey]);

  const openCreateModal = () => {
    setEditingId(null);
    setFormTitle("");
    setFormDescription("");
    setFormDuration(30);
    setFormQuestions([makeEmptyQuestion()]);
    setEditorError(null);
    setEditorOpen(true);
  };

  const openEditModal = async (test: QuizTestSummary) => {
    setEditingId(test.id);
    setFormTitle(test.title);
    setFormDescription(test.description ?? "");
    setFormDuration(test.duration_minutes);
    setFormQuestions([]);
    setEditorError(null);
    setLoadingDetail(true);
    setEditorOpen(true);
    try {
      const detail = await apiRequest<QuizTestAdminDetail>(`/admin/tests/${test.id}`);
      setFormTitle(detail.title);
      setFormDescription(detail.description ?? "");
      setFormDuration(detail.duration_minutes);
      setFormQuestions(
        detail.questions.length > 0 ? detail.questions : [makeEmptyQuestion()],
      );
    } catch (caught) {
      setEditorError(
        caught instanceof Error ? caught.message : "Không tải được chi tiết bài test.",
      );
    } finally {
      setLoadingDetail(false);
    }
  };

  const downloadSampleJson = () => {
    const blob = new Blob([JSON.stringify(SAMPLE_TEST_JSON, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "de_mau_aws_saa_c03.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const exportTestJson = async (test: QuizTestSummary) => {
    try {
      const detail = await apiRequest<QuizTestAdminDetail>(`/admin/tests/${test.id}`);
      const payload = {
        title: detail.title,
        description: detail.description,
        duration_minutes: detail.duration_minutes,
        questions: detail.questions.map((q) => ({
          question: q.question,
          domain: q.domain,
          options: q.options,
          correct_answers: q.correct_answers,
          explanation: q.explanation,
        })),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${test.title.toLowerCase().replace(/[^a-z0-9]+/gi, "_") || "quiz_test"}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (caught) {
      setTestsError(caught instanceof Error ? caught.message : "Không xuất được file JSON.");
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    try {
      const text = await file.text();
      setImportJsonText(text);
      setImportFileName(file.name);
      const baseName = file.name.replace(/\.json$/i, "");
      if (!importDefaultTitle) {
        setImportDefaultTitle(baseName);
      }
      setImportError(null);
      setImportOpen(true);
    } catch {
      setTestsError("Không đọc được tệp JSON đã chọn.");
    } finally {
      event.target.value = "";
    }
  };

  const submitImportJson = async () => {
    const trimmed = importJsonText.trim();
    if (!trimmed) {
      setImportError("Vui lòng chọn file .json hoặc dán nội dung JSON.");
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      setImportError("Cú pháp JSON không hợp lệ. Hãy kiểm tra lại dấu ngoặc hoặc dấu phẩy.");
      return;
    }
    setImporting(true);
    setImportError(null);
    try {
      const params = new URLSearchParams();
      if (importDefaultTitle.trim()) {
        params.set("default_title", importDefaultTitle.trim());
      }
      params.set("default_duration_minutes", String(importDefaultDuration || 30));
      const res = await apiRequest<{ imported: number; items: QuizTestSummary[] }>(
        `/admin/tests/import?${params.toString()}`,
        {
          method: "POST",
          body: parsed,
        },
      );
      setImportOpen(false);
      setImportJsonText("");
      setImportFileName(null);
      setNotice(`Đã nhập thành công ${res.imported} bài test từ JSON.`);
      refreshTests();
    } catch (caught) {
      setImportError(
        caught instanceof Error ? caught.message : "Không nhập được bài test từ JSON.",
      );
    } finally {
      setImporting(false);
    }
  };

  const updateQuestion = (
    index: number,
    updater: (prev: QuizTestQuestionAdmin) => QuizTestQuestionAdmin,
  ) => {
    setFormQuestions((previous) =>
      previous.map((item, idx) => (idx === index ? updater(item) : item)),
    );
  };

  const addQuestion = () => {
    setFormQuestions((previous) => [...previous, makeEmptyQuestion()]);
  };

  const removeQuestion = (index: number) => {
    setFormQuestions((previous) =>
      previous.length <= 1 ? previous : previous.filter((_, idx) => idx !== index),
    );
  };

  const addOptionToQuestion = (qIndex: number) => {
    updateQuestion(qIndex, (q) => {
      if (q.options.length >= OPTION_LETTERS.length) {
        return q;
      }
      const nextLabel = OPTION_LETTERS[q.options.length] ?? `OPT${q.options.length + 1}`;
      return {
        ...q,
        options: [...q.options, { label: nextLabel, text: "" }],
      };
    });
  };

  const removeOptionFromQuestion = (qIndex: number, optIndex: number) => {
    updateQuestion(qIndex, (q) => {
      if (q.options.length <= 2) {
        return q;
      }
      const filtered = q.options.filter((_, idx) => idx !== optIndex);
      const relabeled = relabelOptions({ ...q, options: filtered });
      return {
        ...q,
        ...relabeled,
      };
    });
  };

  const toggleCorrectAnswer = (qIndex: number, label: string) => {
    updateQuestion(qIndex, (q) => {
      const exists = q.correct_answers.includes(label);
      let next: string[];
      if (exists) {
        if (q.correct_answers.length <= 1) {
          return q;
        }
        next = q.correct_answers.filter((item) => item !== label);
      } else {
        next = [...q.correct_answers, label];
      }
      const order = new Map(q.options.map((o, i) => [o.label, i]));
      next.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
      return { ...q, correct_answers: next };
    });
  };

  const saveTest = async () => {
    const title = formTitle.trim();
    if (!title) {
      setEditorError("Vui lòng nhập tên bài test.");
      return;
    }
    if (!Number.isFinite(formDuration) || formDuration < 1 || formDuration > 600) {
      setEditorError("Thời gian làm bài phải từ 1 đến 600 phút.");
      return;
    }
    if (formQuestions.length === 0) {
      setEditorError("Bài test phải có ít nhất 1 câu hỏi.");
      return;
    }
    for (let i = 0; i < formQuestions.length; i += 1) {
      const q = formQuestions[i];
      if (!q.question.trim()) {
        setEditorError(`Câu hỏi số ${i + 1} chưa có nội dung.`);
        return;
      }
      if (q.options.length < 2) {
        setEditorError(`Câu hỏi số ${i + 1} cần ít nhất 2 phương án trả lời.`);
        return;
      }
      for (const opt of q.options) {
        if (!opt.text.trim()) {
          setEditorError(`Phương án ${opt.label} của câu ${i + 1} chưa có nội dung.`);
          return;
        }
      }
      if (q.correct_answers.length === 0) {
        setEditorError(`Câu hỏi số ${i + 1} phải chọn ít nhất 1 đáp án đúng.`);
        return;
      }
    }

    const payload: QuizTestUpsertInput = {
      title,
      description: formDescription.trim() || null,
      duration_minutes: Math.round(formDuration),
      questions: formQuestions.map((q) => ({
        id: q.id,
        question: q.question.trim(),
        domain: q.domain?.trim() || null,
        options: q.options.map((o) => ({ label: o.label, text: o.text.trim() })),
        correct_answers: q.correct_answers,
        explanation: q.explanation?.trim() || null,
      })),
    };

    setSavingTest(true);
    setEditorError(null);
    try {
      if (editingId) {
        await apiRequest<QuizTestAdminDetail>(`/admin/tests/${editingId}`, {
          method: "PATCH",
          body: payload,
        });
        setNotice("Đã cập nhật bài test thành công.");
      } else {
        await apiRequest<QuizTestAdminDetail>("/admin/tests", {
          method: "POST",
          body: payload,
        });
        setNotice("Đã tạo bài test mới thành công.");
      }
      setEditorOpen(false);
      refreshTests();
    } catch (caught) {
      setEditorError(caught instanceof Error ? caught.message : "Không lưu được bài test.");
    } finally {
      setSavingTest(false);
    }
  };

  const confirmDeleteTest = async () => {
    if (!deletingTest) {
      return;
    }
    setDeletingBusy(true);
    try {
      await apiRequest(`/admin/tests/${deletingTest.id}`, { method: "DELETE" });
      setDeletingTest(null);
      setNotice("Đã xóa bài test.");
      refreshTests();
    } catch (caught) {
      setTestsError(caught instanceof Error ? caught.message : "Không xóa được bài test.");
      setDeletingTest(null);
    } finally {
      setDeletingBusy(false);
    }
  };

  if (!ready) {
    return (
      <div className="flex justify-center py-20">
        <Spinner label="Đang kiểm tra quyền truy cập..." />
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="Quản trị" />
        <ErrorState
          message="Không tải được thông tin tài khoản để kiểm tra quyền quản trị."
          onRetry={() => void refreshProfile()}
        />
      </div>
    );
  }

  if (!isAdmin || forbidden) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="Quản trị" description="Khu vực dành cho quản trị viên." />
        <Card>
          <div className="flex flex-col items-start gap-3">
            <Badge tone="danger">Không có quyền truy cập</Badge>
            <p className="text-sm text-muted">
              Tài khoản <strong className="text-brand-900">{profile.email}</strong> không nằm
              trong danh sách quản trị viên. Nếu bạn cần quyền này, hãy liên hệ người phụ trách
              đồ án để bổ sung email vào biến môi trường <code>ADMIN_EMAILS</code>.
            </p>
            <Link
              href="/chat"
              className="inline-flex min-h-10 items-center rounded-lg bg-brand-700 px-4 text-sm font-medium text-white hover:bg-brand-600"
            >
              Về trang hỏi đáp
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Trang quản trị"
        description="Quản lý bộ đề thi thử AWS SAA-C03, quản lý tài khoản người dùng và theo dõi thống kê vận hành hệ thống."
      />

      <div
        role="tablist"
        aria-label="Chức năng quản trị"
        className="flex flex-wrap gap-2 border-b border-line pb-3"
      >
        <Button
          role="tab"
          aria-selected={activeTab === "stats"}
          variant={activeTab === "stats" ? "primary" : "secondary"}
          size="sm"
          onClick={() => selectTab("stats")}
        >
          Thống kê vận hành
        </Button>
        <Button
          role="tab"
          aria-selected={activeTab === "courses"}
          variant={activeTab === "courses" ? "primary" : "secondary"}
          size="sm"
          onClick={() => selectTab("courses")}
        >
          Quản lý khóa học{courseCount !== null ? ` (${courseCount})` : ""}
        </Button>
        <Button
          role="tab"
          aria-selected={activeTab === "tests"}
          variant={activeTab === "tests" ? "primary" : "secondary"}
          size="sm"
          onClick={() => selectTab("tests")}
        >
          Quản lý bài test ({tests.length})
        </Button>
        <Button
          role="tab"
          aria-selected={activeTab === "accounts"}
          variant={activeTab === "accounts" ? "primary" : "secondary"}
          size="sm"
          onClick={() => selectTab("accounts")}
        >
          Quản lý tài khoản{userCount !== null ? ` (${userCount})` : ""}
        </Button>
      </div>

      {notice ? (
        <p role="status" className="rounded-lg bg-success-soft px-4 py-2.5 text-sm text-success">
          {notice}
        </p>
      ) : null}

      {activeTab === "courses" ? (
        <AdminCoursesTab onCountChange={setCourseCount} />
      ) : activeTab === "accounts" ? (
        <AdminAccountsTab currentUserId={profile.id} onCountChange={setUserCount} />
      ) : activeTab === "tests" ? (
        <div className="flex flex-col gap-4">
          <Card className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-brand-900">
                Danh sách bài test (Đề luyện tập)
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Hỗ trợ tùy chỉnh thời gian làm bài, câu hỏi từ 2 đến 15 đáp án (A, B, C, D, E, F...)
                và chọn 1 hoặc nhiều đáp án đúng.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleFileChange}
                className="hidden"
              />
              <Button variant="secondary" size="sm" onClick={downloadSampleJson}>
                Tải file .json mẫu
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setImportError(null);
                  setImportOpen(true);
                }}
              >
                Nhập file .json
              </Button>
              <Button size="sm" onClick={openCreateModal}>
                + Tạo bài test mới
              </Button>
            </div>
          </Card>

          {testsError ? <ErrorState message={testsError} onRetry={refreshTests} /> : null}

          {loadingTests ? (
            <div className="flex justify-center py-12">
              <Spinner label="Đang tải danh sách bài test..." />
            </div>
          ) : tests.length === 0 ? (
            <EmptyState
              title="Chưa có bài test nào"
              description="Hãy tạo bài test đầu tiên hoặc tải lên file .json để học viên bắt đầu luyện đề."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
                    Nhập từ file .json
                  </Button>
                  <Button size="sm" onClick={openCreateModal}>
                    + Tạo bài test mới
                  </Button>
                </div>
              }
            />
          ) : (
            <ul className="grid gap-3">
              {tests.map((test) => (
                <li key={test.id}>
                  <Card className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-brand-900">{test.title}</h3>
                        <Badge tone="brand">{test.duration_minutes} phút</Badge>
                        <Badge tone="muted">{test.question_count} câu hỏi</Badge>
                        {test.multi_answer_count > 0 ? (
                          <Badge tone="accent">
                            {test.multi_answer_count} câu chọn nhiều đáp án
                          </Badge>
                        ) : null}
                      </div>
                      {test.description ? (
                        <p className="mt-1 text-sm text-muted">{test.description}</p>
                      ) : null}
                      <p className="mt-1 text-xs text-muted">
                        Cập nhật: {formatDateTime(test.updated_at)}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <Button variant="secondary" size="sm" onClick={() => openEditModal(test)}>
                        Chỉnh sửa
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => exportTestJson(test)}>
                        Xuất .json
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setDeletingTest(test)}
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
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <label htmlFor="period" className="text-sm text-muted">
              Khoảng thời gian
            </label>
            <Select
              id="period"
              value={days}
              onChange={(event) => {
                setDays(Number(event.target.value));
                setLoadingStats(true);
                setStatsError(null);
                setForbidden(false);
              }}
              className="w-36"
            >
              {PERIODS.map((period) => (
                <option key={period} value={period}>
                  {period} ngày
                </option>
              ))}
            </Select>
            <Button variant="secondary" size="sm" onClick={refreshStats} disabled={loadingStats}>
              Làm mới
            </Button>
          </div>

          {loadingStats && !stats ? (
            <div className="flex justify-center py-12">
              <Spinner label="Đang tải thống kê..." />
            </div>
          ) : null}

          {statsError ? <ErrorState message={statsError} onRetry={refreshStats} /> : null}

          {stats ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <KpiCard
                  label="Câu hỏi trong kho"
                  value={formatNumber(stats.totals.questions)}
                  hint={`${formatNumber(stats.totals.documents)} tài liệu · ${formatNumber(
                    stats.totals.chunks,
                  )} chunk`}
                />
                <KpiCard
                  label={`Lượt hỏi (${stats.period_days} ngày)`}
                  value={formatNumber(stats.totals.queries)}
                  hint={`${formatNumber(stats.totals.sessions)} phiên hội thoại`}
                />
                <KpiCard
                  label="Chi phí ước tính"
                  value={formatUsd(stats.totals.cost_usd)}
                  hint="Theo bảng giá trong config/generation.yaml"
                />
                <KpiCard
                  label="Tỷ lệ từ chối"
                  value={formatPercent(stats.totals.refusal_rate)}
                  hint={`Tỷ lệ lỗi ${formatPercent(stats.totals.error_rate)}`}
                  tone={stats.totals.refusal_rate > 0.2 ? "warn" : "normal"}
                />
                <KpiCard
                  label="Độ trễ phản hồi p95"
                  value={formatMs(stats.totals.latency_p95_ms)}
                  hint={`Trung vị p50: ${formatMs(stats.totals.latency_p50_ms)}`}
                />
                <KpiCard
                  label="TTFT p95"
                  value={formatMs(stats.totals.ttft_p95_ms)}
                  hint="Thời gian tới token đầu tiên"
                />
              </div>

              <Card>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-brand-900">Hoạt động theo ngày</h2>
                  <span className="text-xs text-muted">
                    Tạo lúc {formatDateTime(stats.generated_at)}
                  </span>
                </div>
                {stats.daily.length === 0 ? (
                  <div className="mt-3">
                    <EmptyState
                      title="Chưa có lượt hỏi nào trong kỳ"
                      description="Số liệu sẽ xuất hiện sau khi người dùng đặt câu hỏi qua chatbot."
                    />
                  </div>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[520px] text-sm">
                      <thead>
                        <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                          <th className="py-2 pr-3 font-medium">Ngày</th>
                          <th className="py-2 pr-3 font-medium">Lượt hỏi</th>
                          <th className="py-2 pr-3 font-medium">Từ chối</th>
                          <th className="py-2 pr-3 font-medium">Chi phí</th>
                          <th className="py-2 font-medium">Độ trễ p95</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stats.daily.map((point) => (
                          <tr key={point.day} className="border-b border-line last:border-0">
                            <td className="py-2 pr-3 font-medium text-brand-900">
                              {formatDate(point.day)}
                            </td>
                            <td className="py-2 pr-3">{formatNumber(point.queries)}</td>
                            <td className="py-2 pr-3">{formatNumber(point.refusals)}</td>
                            <td className="py-2 pr-3">{formatUsd(point.cost_usd)}</td>
                            <td className="py-2">{formatMs(point.latency_p95_ms)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </>
          ) : null}
        </div>
      )}

      {/* Modal Tạo / Chỉnh sửa Bài test */}
      <Modal
        open={editorOpen}
        title={editingId ? "Chỉnh sửa bài test" : "Tạo bài test mới"}
        onClose={() => (savingTest ? undefined : setEditorOpen(false))}
        wide
      >
        {loadingDetail ? (
          <div className="flex justify-center py-12">
            <Spinner label="Đang tải dữ liệu bài test..." />
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
              <div>
                <Label htmlFor="test-title">Tên bài test *</Label>
                <Input
                  id="test-title"
                  placeholder="Ví dụ: Đề thi thử AWS SAA-C03 số 2"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="test-duration">Thời gian (phút) *</Label>
                <Input
                  id="test-duration"
                  type="number"
                  min={1}
                  max={600}
                  value={formDuration}
                  onChange={(e) => setFormDuration(Number(e.target.value))}
                />
              </div>
            </div>

            <div>
              <Label htmlFor="test-desc">Mô tả bài test (tùy chọn)</Label>
              <Input
                id="test-desc"
                placeholder="Mô tả ngắn gọn về nội dung hoặc phạm vi kiến thức của đề..."
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
              />
            </div>

            <div className="flex items-center justify-between border-t border-line pt-4">
              <div>
                <h3 className="text-sm font-semibold text-brand-900">
                  Danh sách câu hỏi ({formQuestions.length} câu)
                </h3>
                <p className="text-xs text-muted">
                  Tích vào ô vuông trước các phương án A, B, C, D, E... để chọn 1 hoặc nhiều đáp án
                  đúng.
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={addQuestion}>
                + Thêm câu hỏi
              </Button>
            </div>

            <div className="flex flex-col gap-4">
              {formQuestions.map((q, qIdx) => (
                <div
                  key={q.id ?? `new-${qIdx}`}
                  className="rounded-xl border border-line bg-surface/50 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex size-6 items-center justify-center rounded-full bg-brand-700 text-xs font-semibold text-white">
                        {qIdx + 1}
                      </span>
                      <span className="text-sm font-semibold text-brand-900">
                        Câu hỏi {qIdx + 1}
                      </span>
                      <Badge tone={q.correct_answers.length > 1 ? "accent" : "brand"}>
                        Đáp án đúng: {q.correct_answers.join(", ")} (
                        {q.correct_answers.length > 1
                          ? `Chọn ${q.correct_answers.length} đáp án`
                          : "1 đáp án"}
                        )
                      </Badge>
                    </div>
                    {formQuestions.length > 1 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => removeQuestion(qIdx)}
                      >
                        <span className="text-xs text-danger">Xóa câu này</span>
                      </Button>
                    ) : null}
                  </div>

                  <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_240px]">
                    <div>
                      <Label htmlFor={`q-text-${qIdx}`}>Nội dung câu hỏi *</Label>
                      <Textarea
                        id={`q-text-${qIdx}`}
                        rows={2}
                        placeholder="Nhập nội dung câu hỏi..."
                        value={q.question}
                        onChange={(e) =>
                          updateQuestion(qIdx, (prev) => ({
                            ...prev,
                            question: e.target.value,
                          }))
                        }
                      />
                    </div>
                    <div>
                      <Label htmlFor={`q-domain-${qIdx}`}>Lĩnh vực</Label>
                      <Select
                        id={`q-domain-${qIdx}`}
                        value={q.domain ?? ""}
                        onChange={(e) =>
                          updateQuestion(qIdx, (prev) => ({
                            ...prev,
                            domain: e.target.value || null,
                          }))
                        }
                      >
                        {DOMAIN_OPTIONS.map((d) => (
                          <option key={d.code} value={d.code}>
                            {d.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>

                  <div className="mt-3">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase tracking-wide text-muted">
                        Các phương án trả lời (Tích chọn 1 hoặc nhiều đáp án đúng)
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => addOptionToQuestion(qIdx)}
                        disabled={q.options.length >= OPTION_LETTERS.length}
                      >
                        + Thêm đáp án ({OPTION_LETTERS[q.options.length] ?? "+"})
                      </Button>
                    </div>

                    <div className="flex flex-col gap-2">
                      {q.options.map((opt, optIdx) => {
                        const isCorrect = q.correct_answers.includes(opt.label);
                        return (
                          <div
                            key={opt.label}
                            className={`flex items-center gap-2 rounded-lg border p-2 ${
                              isCorrect
                                ? "border-success bg-success-soft/60"
                                : "border-line bg-white"
                            }`}
                          >
                            <label className="flex cursor-pointer items-center gap-2 px-1 text-sm font-semibold text-brand-900">
                              <input
                                type="checkbox"
                                checked={isCorrect}
                                onChange={() => toggleCorrectAnswer(qIdx, opt.label)}
                                className="size-4 accent-[#1F4E79]"
                                title="Đánh dấu là đáp án đúng"
                              />
                              <span>{opt.label}.</span>
                            </label>
                            <Input
                              placeholder={`Nội dung đáp án ${opt.label}...`}
                              value={opt.text}
                              onChange={(e) => {
                                const val = e.target.value;
                                updateQuestion(qIdx, (prev) => ({
                                  ...prev,
                                  options: prev.options.map((item, idx) =>
                                    idx === optIdx ? { ...item, text: val } : item,
                                  ),
                                }));
                              }}
                              className="flex-1"
                            />
                            {q.options.length > 2 ? (
                              <button
                                type="button"
                                onClick={() => removeOptionFromQuestion(qIdx, optIdx)}
                                className="rounded px-2 py-1 text-xs text-danger hover:bg-danger-soft"
                                title={`Xóa đáp án ${opt.label}`}
                              >
                                Xóa
                              </button>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="mt-3">
                    <Label htmlFor={`q-exp-${qIdx}`}>Giải thích đáp án (tùy chọn, hỗ trợ Markdown)</Label>
                    <Textarea
                      id={`q-exp-${qIdx}`}
                      rows={2}
                      placeholder="Giải thích vì sao đáp án đúng và vì sao các phương án khác sai..."
                      value={q.explanation ?? ""}
                      onChange={(e) =>
                        updateQuestion(qIdx, (prev) => ({
                          ...prev,
                          explanation: e.target.value,
                        }))
                      }
                    />
                  </div>
                </div>
              ))}
            </div>

            {editorError ? (
              <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                {editorError}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
              <Button variant="secondary" size="sm" onClick={addQuestion}>
                + Thêm câu hỏi vào cuối đề
              </Button>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  onClick={() => setEditorOpen(false)}
                  disabled={savingTest}
                >
                  Hủy
                </Button>
                <Button onClick={saveTest} disabled={savingTest}>
                  {savingTest
                    ? "Đang lưu..."
                    : editingId
                      ? "Lưu thay đổi"
                      : "Tạo bài test"}
                </Button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Nhập nhanh từ file .json */}
      <Modal
        open={importOpen}
        title="Nhập đề thi nhanh từ file .json"
        onClose={() => (importing ? undefined : setImportOpen(false))}
        wide
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-100 bg-brand-50/60 p-3.5">
            <div className="text-xs text-brand-900">
              <p className="font-semibold">Hỗ trợ linh hoạt nhiều cấu trúc file .json:</p>
              <p className="mt-0.5 text-muted">
                1 bài test (có <code>title</code>, <code>duration_minutes</code>,{" "}
                <code>questions</code>), mảng nhiều bài test, hoặc mảng câu hỏi thuần. Đáp án có thể
                từ A, B, C, D, E, F... và <code>correct_answers</code> có thể chứa 1 hoặc nhiều đáp
                án đúng (ví dụ <code>[&quot;A&quot;, &quot;C&quot;]</code>).
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={downloadSampleJson}>
                Tải file .json mẫu
              </Button>
              <Button
                size="sm"
                onClick={() => fileInputRef.current?.click()}
              >
                Chọn file .json từ máy
              </Button>
            </div>
          </div>

          {importFileName ? (
            <p className="text-xs text-success">
              Đã nạp tệp: <strong>{importFileName}</strong>
            </p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
            <div>
              <Label htmlFor="import-default-title">
                Tên bài test mặc định (dùng khi file JSON chưa ghi trường title)
              </Label>
              <Input
                id="import-default-title"
                placeholder="Ví dụ: Đề luyện tập AWS SAA-C03"
                value={importDefaultTitle}
                onChange={(e) => setImportDefaultTitle(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="import-default-duration">Thời gian mặc định (phút)</Label>
              <Input
                id="import-default-duration"
                type="number"
                min={1}
                max={600}
                value={importDefaultDuration}
                onChange={(e) => setImportDefaultDuration(Number(e.target.value))}
              />
            </div>
          </div>

          <div>
            <Label htmlFor="import-json-content">Nội dung JSON</Label>
            <Textarea
              id="import-json-content"
              rows={10}
              placeholder='Dán nội dung JSON vào đây hoặc bấm "Chọn file .json từ máy"...'
              value={importJsonText}
              onChange={(e) => setImportJsonText(e.target.value)}
              className="font-mono text-xs"
            />
          </div>

          {importError ? (
            <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {importError}
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => setImportOpen(false)}
              disabled={importing}
            >
              Hủy
            </Button>
            <Button onClick={submitImportJson} disabled={importing}>
              {importing ? "Đang nhập đề..." : "Tải đề lên hệ thống"}
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={deletingTest !== null}
        title="Xóa bài test?"
        description={`Bài test “${deletingTest?.title ?? ""}” sẽ bị xóa vĩnh viễn khỏi danh sách luyện đề. Thao tác này không thể hoàn tác.`}
        confirmLabel="Xóa bài test"
        busy={deletingBusy}
        onConfirm={confirmDeleteTest}
        onClose={() => (deletingBusy ? undefined : setDeletingTest(null))}
      />
    </div>
  );
}

export default function AdminPage() {
  return (
    <Suspense
      fallback={
        <div className="flex justify-center py-20">
          <Spinner label="Đang tải trang quản trị..." />
        </div>
      }
    >
      <AdminPageContent />
    </Suspense>
  );
}

function KpiCard({
  label,
  value,
  hint,
  tone = "normal",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "normal" | "warn";
}) {
  return (
    <Card>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p
        className={`mt-1.5 text-2xl font-semibold tracking-tight ${
          tone === "warn" ? "text-danger" : "text-brand-900"
        }`}
      >
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </Card>
  );
}
