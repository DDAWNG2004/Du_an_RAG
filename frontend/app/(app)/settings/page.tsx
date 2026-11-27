"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { useAuth } from "@/components/AuthProvider";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  ErrorState,
  Input,
  Label,
  PageHeader,
  Select,
  Spinner,
  cn,
} from "@/components/ui";
import { API_URL, apiRequest } from "@/lib/api";
import {
  clearPreferences,
  savePreferences,
  usePreferences,
} from "@/lib/preferences";
import { createBrowserSupabase } from "@/lib/supabase/client";
import type {
  AnswerLanguage,
  AnswerMode,
  AppMeta,
  Preferences,
  ThemeMode,
} from "@/lib/types";

const THEME_OPTIONS: Array<{
  code: ThemeMode;
  label: string;
  description: string;
}> = [
  {
    code: "light",
    label: "Chế độ sáng",
    description: "Giao diện nền sáng rõ ràng, phù hợp môi trường đủ ánh sáng.",
  },
  {
    code: "dark",
    label: "Chế độ tối",
    description: "Giao diện nền tối dịu mắt khi ôn tập vào buổi tối.",
  },
  {
    code: "system",
    label: "Theo trình duyệt",
    description: "Tự động chuyển Sáng hoặc Tối theo cài đặt của trình duyệt / hệ điều hành.",
  },
];

export default function SettingsPage() {
  const { user, profile, isAdmin, signOut } = useAuth();
  const router = useRouter();

  const [meta, setMeta] = useState<AppMeta | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const preferences = usePreferences();
  const [savedAt, setSavedAt] = useState<string | null>(null);

  // --- Thông tin cá nhân ---
  const metadata = (user?.user_metadata ?? {}) as Record<string, unknown>;
  const initialFullName = typeof metadata.full_name === "string" ? metadata.full_name : "";
  const initialPhone = typeof metadata.phone === "string" ? metadata.phone : "";
  const initialStudyGoal = typeof metadata.study_goal === "string" ? metadata.study_goal : "";

  const [fullNameDraft, setFullNameDraft] = useState<string | null>(null);
  const [phoneDraft, setPhoneDraft] = useState<string | null>(null);
  const [studyGoalDraft, setStudyGoalDraft] = useState<string | null>(null);

  const fullName = fullNameDraft ?? initialFullName;
  const phone = phoneDraft ?? initialPhone;
  const studyGoal = studyGoalDraft ?? initialStudyGoal;

  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  // --- Quản lý mật khẩu ---
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [sendingResetEmail, setSendingResetEmail] = useState(false);
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // --- Xóa toàn bộ dữ liệu ---
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadMeta = useCallback(() => {
    apiRequest<AppMeta>("/meta")
      .then((data) => {
        setMeta(data);
        setMetaError(null);
      })
      .catch((caught: unknown) =>
        setMetaError(caught instanceof Error ? caught.message : "Không tải được tùy chọn."),
      )
      .finally(() => setLoadingMeta(false));
  }, []);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  const update = (patch: Partial<Preferences>) => {
    savePreferences({ ...preferences, ...patch });
    setSavedAt(new Date().toLocaleTimeString("vi-VN"));
  };

  const handleSaveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (savingProfile) {
      return;
    }
    setSavingProfile(true);
    setProfileError(null);
    setProfileNotice(null);
    const supabase = createBrowserSupabase();
    try {
      const { error } = await supabase.auth.updateUser({
        data: {
          full_name: fullName.trim(),
          phone: phone.trim(),
          study_goal: studyGoal.trim(),
        },
      });
      if (error) {
        setProfileError(error.message || "Không lưu được thông tin cá nhân.");
        return;
      }
      setProfileNotice("Đã cập nhật thông tin cá nhân thành công.");
    } catch {
      setProfileError("Không kết nối được dịch vụ xác thực để lưu hồ sơ.");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (savingPassword) {
      return;
    }
    setPasswordError(null);
    setPasswordNotice(null);

    if (newPassword.length < 6) {
      setPasswordError("Mật khẩu mới cần tối thiểu 6 ký tự.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Mật khẩu xác nhận không khớp với mật khẩu mới.");
      return;
    }
    if (currentPassword && currentPassword === newPassword) {
      setPasswordError("Mật khẩu mới phải khác mật khẩu hiện tại.");
      return;
    }

    setSavingPassword(true);
    const supabase = createBrowserSupabase();
    try {
      const userEmail = profile?.email ?? user?.email;
      if (currentPassword.trim() && userEmail) {
        const { error: verifyError } = await supabase.auth.signInWithPassword({
          email: userEmail,
          password: currentPassword,
        });
        if (verifyError) {
          setPasswordError("Mật khẩu hiện tại không chính xác.");
          return;
        }
      }

      const { error: updateError } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (updateError) {
        const lower = updateError.message.toLowerCase();
        if (lower.includes("same password") || lower.includes("different")) {
          setPasswordError("Mật khẩu mới phải khác mật khẩu hiện tại.");
        } else {
          setPasswordError("Không đổi được mật khẩu. Vui lòng thử lại.");
        }
        return;
      }

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordNotice("Đã cập nhật mật khẩu mới thành công.");
    } catch {
      setPasswordError("Đã xảy ra lỗi khi cập nhật mật khẩu.");
    } finally {
      setSavingPassword(false);
    }
  };

  const handleSendResetEmail = async () => {
    const userEmail = profile?.email ?? user?.email;
    if (!userEmail || sendingResetEmail) {
      return;
    }
    setSendingResetEmail(true);
    setPasswordError(null);
    setPasswordNotice(null);
    try {
      const response = await fetch(`${API_URL}/auth/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ email: userEmail }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        message?: string;
        detail?: { message?: string };
      };
      if (!response.ok) {
        setPasswordError(body.detail?.message ?? "Không gửi được email đặt lại mật khẩu.");
        return;
      }
      setPasswordNotice(
        `Đã gửi liên kết đặt lại mật khẩu tới hộp thư ${userEmail}. Hãy kiểm tra email của bạn.`,
      );
    } catch {
      setPasswordError("Không kết nối được máy chủ để gửi email.");
    } finally {
      setSendingResetEmail(false);
    }
  };

  const clearAllData = async () => {
    setClearing(true);
    setClearError(null);
    try {
      const sessions = await apiRequest<{ deleted: number }>("/sessions", {
        method: "DELETE",
      });
      const attempts = await apiRequest<{ deleted: number }>("/quiz/attempts", {
        method: "DELETE",
      });
      clearPreferences();
      setConfirmOpen(false);
      setNotice(
        `Đã xóa ${sessions.deleted} phiên hội thoại và ${attempts.deleted} lượt làm bài. Tùy chọn cá nhân đã được đặt lại.`,
      );
    } catch (caught) {
      setClearError(caught instanceof Error ? caught.message : "Không xóa được dữ liệu.");
    } finally {
      setClearing(false);
    }
  };

  const email = profile?.email ?? user?.email ?? "Chưa đăng nhập";
  const provider =
    (user?.user_metadata?.provider as string | undefined) ??
    (user?.app_metadata?.provider as string | undefined) ??
    "email";
  const createdAt = user?.created_at
    ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium" }).format(
        new Date(user.created_at),
      )
    : null;
  const modeOptions = meta?.modes ?? [];
  const languageOptions = meta?.languages ?? [];
  const selectedModel = preferences.model || meta?.default_model || "";

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Cài đặt"
        description="Quản lý thông tin cá nhân, bảo mật mật khẩu, chế độ giao diện Sáng / Tối và tùy chọn trả lời của chatbot."
      />

      {notice ? (
        <p role="status" className="rounded-lg bg-success-soft px-3 py-2 text-sm text-success">
          {notice}
        </p>
      ) : null}
      {clearError ? <ErrorState message={clearError} /> : null}

      {/* 1. Thông tin cá nhân */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
          <div className="flex items-center gap-3">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-brand-700 text-lg font-semibold text-white">
              {(fullName.trim() || email).slice(0, 1).toUpperCase()}
            </div>
            <div>
              <h2 className="text-base font-semibold text-brand-900">Thông tin cá nhân</h2>
              <p className="text-sm text-muted">{email}</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <Badge tone={isAdmin ? "accent" : "brand"}>
                  {isAdmin ? "Quản trị viên" : "Học viên"}
                </Badge>
                <Badge tone="muted">
                  {provider === "google" ? "Liên kết Google (Gmail)" : "Tài khoản Email"}
                </Badge>
                {createdAt ? (
                  <span className="text-xs text-muted">Tham gia ngày {createdAt}</span>
                ) : null}
              </div>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={async () => {
              await signOut();
              router.replace("/login");
              router.refresh();
            }}
          >
            Đăng xuất
          </Button>
        </div>

        <form onSubmit={handleSaveProfile} className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="profile-fullname">Họ và tên hiển thị</Label>
              <Input
                id="profile-fullname"
                placeholder="Nhập họ và tên của bạn..."
                value={fullName}
                maxLength={120}
                onChange={(e) => setFullNameDraft(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="profile-phone">Số điện thoại</Label>
              <Input
                id="profile-phone"
                type="tel"
                placeholder="Ví dụ: 0912 345 678"
                value={phone}
                maxLength={30}
                onChange={(e) => setPhoneDraft(e.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="profile-email">Địa chỉ Email đăng nhập</Label>
              <Input id="profile-email" value={email} disabled readOnly />
            </div>
            <div>
              <Label htmlFor="profile-goal">Mục tiêu luyện thi AWS SAA-C03</Label>
              <Input
                id="profile-goal"
                placeholder="Ví dụ: Đạt 800/1000 điểm trong tháng tới"
                value={studyGoal}
                maxLength={200}
                onChange={(e) => setStudyGoalDraft(e.target.value)}
              />
            </div>
          </div>

          {profileError ? (
            <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {profileError}
            </p>
          ) : null}
          {profileNotice ? (
            <p
              role="status"
              className="rounded-lg bg-success-soft px-3 py-2 text-sm text-success"
            >
              {profileNotice}
            </p>
          ) : null}

          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={savingProfile}>
              {savingProfile ? "Đang lưu..." : "Lưu thông tin cá nhân"}
            </Button>
          </div>
        </form>
      </Card>

      {/* 2. Quản lý mật khẩu */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-brand-900">Quản lý mật khẩu</h2>
            <p className="mt-0.5 text-xs text-muted">
              Đổi mật khẩu trực tiếp hoặc nhận liên kết đặt lại mật khẩu qua hộp thư Gmail của bạn.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void handleSendResetEmail()}
            disabled={sendingResetEmail}
          >
            {sendingResetEmail ? "Đang gửi email..." : "Gửi email đặt lại mật khẩu"}
          </Button>
        </div>

        <form onSubmit={handleChangePassword} className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <Label htmlFor="current-password">
                Mật khẩu hiện tại{" "}
                <span className="font-normal text-muted">(để trống nếu đăng nhập Google)</span>
              </Label>
              <Input
                id="current-password"
                type={showPasswords ? "text" : "password"}
                autoComplete="current-password"
                placeholder="Nhập mật khẩu hiện tại"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="new-password">Mật khẩu mới *</Label>
              <Input
                id="new-password"
                type={showPasswords ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Tối thiểu 6 ký tự"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </div>
            <div>
              <Label htmlFor="confirm-new-password">Xác nhận mật khẩu mới *</Label>
              <Input
                id="confirm-new-password"
                type={showPasswords ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Nhập lại mật khẩu mới"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
            </div>
          </div>

          {passwordError ? (
            <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {passwordError}
            </p>
          ) : null}
          {passwordNotice ? (
            <p
              role="status"
              className="rounded-lg bg-success-soft px-3 py-2 text-sm text-success"
            >
              {passwordNotice}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={showPasswords}
                onChange={(e) => setShowPasswords(e.target.checked)}
                className="size-4 accent-[#1F4E79]"
              />
              Hiển thị mật khẩu khi nhập
            </label>
            <Button type="submit" size="sm" disabled={savingPassword}>
              {savingPassword ? "Đang cập nhật..." : "Cập nhật mật khẩu"}
            </Button>
          </div>
        </form>
      </Card>

      {/* 3. Chế độ giao diện (Sáng / Tối / Theo trình duyệt) */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-brand-900">Giao diện hiển thị</h2>
            <p className="mt-0.5 text-xs text-muted">
              Chuyển đổi giữa chế độ Sáng, Tối hoặc tự động đồng bộ theo giao diện trình duyệt đang
              để.
            </p>
          </div>
          {savedAt ? <span className="text-xs text-muted">Đã lưu lúc {savedAt}</span> : null}
        </div>

        <fieldset className="mt-4">
          <legend className="sr-only">Chọn chế độ màu giao diện</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            {THEME_OPTIONS.map((option) => {
              const selected = preferences.theme === option.code;
              return (
                <label
                  key={option.code}
                  className={cn(
                    "flex cursor-pointer flex-col gap-1.5 rounded-xl border p-4 transition-colors",
                    selected
                      ? "border-brand-500 bg-brand-50"
                      : "border-line bg-white hover:border-brand-200",
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-sm font-semibold text-brand-900">
                      <input
                        type="radio"
                        name="theme-mode"
                        value={option.code}
                        checked={selected}
                        onChange={() => update({ theme: option.code })}
                        className="size-4 accent-[#1F4E79]"
                      />
                      {option.label}
                    </span>
                    <ThemeOptionIcon mode={option.code} />
                  </span>
                  <span className="pl-6 text-xs leading-relaxed text-muted">
                    {option.description}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

      </Card>

      {/* 4. Cách trả lời của Chatbot */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-brand-900">Cách trả lời của Chatbot</h2>
          {savedAt ? <span className="text-xs text-muted">Đã lưu lúc {savedAt}</span> : null}
        </div>

        {loadingMeta ? (
          <div className="mt-4">
            <Spinner label="Đang tải tùy chọn..." />
          </div>
        ) : metaError ? (
          <div className="mt-4">
            <ErrorState
              message={metaError}
              onRetry={() => {
                setLoadingMeta(true);
                setMetaError(null);
                loadMeta();
              }}
            />
          </div>
        ) : (
          <div className="mt-4 flex flex-col gap-5">
            <div>
              <Label htmlFor="model">Mô hình</Label>
              <Select
                id="model"
                value={selectedModel}
                onChange={(event) => update({ model: event.target.value })}
              >
                {meta?.models.map((model) => (
                  <option key={model.code} value={model.code}>
                    {model.label}
                  </option>
                ))}
              </Select>
              <p className="mt-1.5 text-xs text-muted">
                {meta?.models.find((model) => model.code === selectedModel)?.description ??
                  "Mô hình sinh câu trả lời đang được hệ thống hỗ trợ."}
              </p>
            </div>

            <fieldset>
              <legend className="mb-1.5 block text-sm font-medium text-brand-900">
                Chế độ trả lời
              </legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {modeOptions.map((mode) => {
                  const selected = preferences.mode === mode.code;
                  return (
                    <label
                      key={mode.code}
                      className={cn(
                        "flex cursor-pointer flex-col gap-1 rounded-xl border px-4 py-3 transition-colors",
                        selected
                          ? "border-brand-500 bg-brand-50"
                          : "border-line bg-white hover:border-brand-200",
                      )}
                    >
                      <span className="flex items-center gap-2 text-sm font-medium text-brand-900">
                        <input
                          type="radio"
                          name="answer-mode"
                          value={mode.code}
                          checked={selected}
                          onChange={() => update({ mode: mode.code as AnswerMode })}
                          className="size-4 accent-[#1F4E79]"
                        />
                        {mode.label}
                      </span>
                      {mode.description ? (
                        <span className="pl-6 text-xs leading-relaxed text-muted">
                          {mode.description}
                        </span>
                      ) : null}
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <fieldset>
              <legend className="mb-1.5 block text-sm font-medium text-brand-900">
                Ngôn ngữ trả lời
              </legend>
              <div className="flex flex-wrap gap-2">
                {languageOptions.map((language) => {
                  const selected = preferences.language === language.code;
                  return (
                    <label
                      key={language.code}
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-2 rounded-full border px-4 py-2 text-sm transition-colors",
                        selected
                          ? "border-brand-500 bg-brand-50 text-brand-900"
                          : "border-line bg-white text-muted hover:border-brand-200",
                      )}
                    >
                      <input
                        type="radio"
                        name="answer-language"
                        value={language.code}
                        checked={selected}
                        onChange={() => update({ language: language.code as AnswerLanguage })}
                        className="size-4 accent-[#1F4E79]"
                      />
                      {language.label}
                    </label>
                  );
                })}
              </div>
              <p className="mt-1.5 text-xs text-muted">
                Giao diện luôn hiển thị bằng tiếng Việt; tùy chọn này chỉ đổi ngôn ngữ của câu
                trả lời.
              </p>
            </fieldset>
          </div>
        )}
      </Card>

      {/* 5. Vùng nguy hiểm */}
      <Card className="border-[#f0cccc]">
        <h2 className="text-base font-semibold text-danger">Vùng nguy hiểm</h2>
        <p className="mt-1 text-sm text-muted">
          Xóa toàn bộ phiên hội thoại, tin nhắn, lịch sử làm bài và tùy chọn cá nhân trên thiết bị
          này. Tài khoản đăng nhập vẫn được giữ.
        </p>
        <Button variant="danger" className="mt-3" onClick={() => setConfirmOpen(true)}>
          Xóa toàn bộ dữ liệu của tôi
        </Button>
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        title="Xóa toàn bộ dữ liệu?"
        description="Toàn bộ cuộc trò chuyện, tin nhắn và lịch sử làm bài của bạn sẽ bị xóa vĩnh viễn. Thao tác này không thể hoàn tác."
        confirmLabel="Xóa vĩnh viễn"
        busy={clearing}
        onConfirm={clearAllData}
        onClose={() => (clearing ? undefined : setConfirmOpen(false))}
      />
    </div>
  );
}

function ThemeOptionIcon({ mode }: { mode: ThemeMode }) {
  if (mode === "light") {
    return (
      <svg viewBox="0 0 20 20" fill="none" className="size-5 text-accent" aria-hidden="true">
        <circle cx="10" cy="10" r="3.5" stroke="currentColor" strokeWidth="1.6" />
        <path
          d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (mode === "dark") {
    return (
      <svg viewBox="0 0 20 20" fill="none" className="size-5 text-accent" aria-hidden="true">
        <path
          d="M16.5 11.8A6.8 6.8 0 0 1 8.2 3.5a6.8 6.8 0 1 0 8.3 8.3z"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 20 20" fill="none" className="size-5 text-brand-700" aria-hidden="true">
      <rect
        x="2.5"
        y="3.5"
        width="15"
        height="10.5"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path d="M6.5 17h7M10 14v3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
