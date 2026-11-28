"use client";

import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";

import { Button, Input, Label } from "@/components/ui";
import { API_URL } from "@/lib/api";
import { createBrowserSupabase } from "@/lib/supabase/client";

type Mode = "signin" | "signup" | "forgot";

function translateAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("invalid login credentials")) {
    return "Email hoặc mật khẩu không đúng. Bạn kiểm tra lại giúp nhé.";
  }
  if (lower.includes("email not confirmed")) {
    return "Email chưa được xác nhận. Hãy mở hộp thư Gmail và bấm nút kích hoạt tài khoản trước khi đăng nhập.";
  }
  if (lower.includes("user already registered")) {
    return "Email này đã có tài khoản. Hãy chuyển sang đăng nhập.";
  }
  if (lower.includes("password should be at least")) {
    return "Mật khẩu cần tối thiểu 6 ký tự.";
  }
  if (lower.includes("rate limit") || lower.includes("too many")) {
    return "Bạn thử quá nhiều lần. Vui lòng đợi một lát rồi thử lại.";
  }
  if (lower.includes("unable to validate email") || lower.includes("invalid email")) {
    return "Địa chỉ email không hợp lệ.";
  }
  return "Không đăng nhập được. Vui lòng thử lại.";
}

function translateCallbackError(code: string | null): string | null {
  if (!code) {
    return null;
  }
  switch (code) {
    case "google_cancelled":
      return "Bạn đã hủy đăng nhập bằng Google.";
    case "google_not_configured":
      return "Tính năng đăng nhập bằng Google chưa được cấu hình trên máy chủ.";
    case "google_email_unverified":
      return "Tài khoản Google của bạn chưa xác minh địa chỉ email.";
    case "reset_link_expired":
      return "Liên kết đặt lại mật khẩu đã hết hạn hoặc đã được sử dụng. Hãy yêu cầu gửi lại.";
    case "invalid_link":
      return "Liên kết xác thực không hợp lệ hoặc đã hết hạn.";
    default:
      return "Xác thực tài khoản thất bại. Vui lòng thử lại.";
  }
}

function safeNext(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) {
    return "/chat";
  }
  return raw;
}

const PHONE_RE = /^[0-9+\-\s()]{8,20}$/;

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [mode, setMode] = useState<Mode>("signin");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(() =>
    translateCallbackError(searchParams.get("error")),
  );
  const [notice, setNotice] = useState<string | null>(null);

  const nextPath = safeNext(searchParams.get("next"));

  const switchMode = (nextMode: Mode) => {
    setMode(nextMode);
    setError(null);
    setNotice(null);
  };

  const googleLoginHref = `${API_URL}/auth/google/login?${new URLSearchParams({
    next: nextPath,
  }).toString()}`;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError("Bạn nhập địa chỉ email để tiếp tục.");
      return;
    }

    if (mode === "forgot") {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const response = await fetch(`${API_URL}/auth/forgot-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ email: trimmedEmail }),
        });
        const body = (await response.json().catch(() => ({}))) as {
          message?: string;
          detail?: { message?: string };
        };
        if (!response.ok) {
          setError(
            body.detail?.message ?? "Không gửi được email đặt lại mật khẩu. Vui lòng thử lại.",
          );
          return;
        }
        setNotice(
          body.message ??
            "Nếu email tồn tại trong hệ thống, liên kết đặt lại mật khẩu đã được gửi tới hộp thư của bạn.",
        );
      } catch {
        setError("Không kết nối được máy chủ. Vui lòng kiểm tra backend đang chạy.");
      } finally {
        setBusy(false);
      }
      return;
    }

    if (mode === "signup") {
      const trimmedName = fullName.trim();
      const trimmedPhone = phone.trim();
      if (!trimmedName) {
        setError("Vui lòng nhập họ và tên của bạn.");
        return;
      }
      if (!PHONE_RE.test(trimmedPhone)) {
        setError("Vui lòng nhập số điện thoại hợp lệ (8–15 chữ số).");
        return;
      }
      if (password.length < 6) {
        setError("Mật khẩu cần tối thiểu 6 ký tự.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Mật khẩu xác nhận không khớp với mật khẩu đã nhập.");
        return;
      }

      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const response = await fetch(`${API_URL}/auth/signup`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            full_name: trimmedName,
            phone: trimmedPhone,
            email: trimmedEmail,
            password,
            next: nextPath,
          }),
        });
        const body = (await response.json().catch(() => ({}))) as {
          message?: string;
          detail?: { message?: string };
        };
        if (!response.ok) {
          setError(body.detail?.message ?? "Không tạo được tài khoản. Vui lòng thử lại.");
          return;
        }
        setNotice(
          body.message ??
            "Tài khoản đã được tạo. Hãy mở hộp thư Gmail để xác nhận email trước khi đăng nhập.",
        );
        setPassword("");
        setConfirmPassword("");
        setMode("signin");
      } catch {
        setError("Không kết nối được máy chủ. Vui lòng kiểm tra backend đang chạy.");
      } finally {
        setBusy(false);
      }
      return;
    }

    if (password.length < 6) {
      setError("Mật khẩu cần tối thiểu 6 ký tự.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const supabase = createBrowserSupabase();
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });
      if (signInError) {
        setError(translateAuthError(signInError.message));
        return;
      }
      router.replace(nextPath);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="grid h-dvh overflow-hidden lg:grid-cols-[1fr_1fr]">
      <section className="relative hidden flex-col justify-between overflow-hidden bg-brand-900 p-7 text-white lg:flex xl:p-9">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 size-80 rounded-full bg-brand-700/60 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-32 -left-16 size-80 rounded-full bg-brand-500/30 blur-3xl"
        />
        <div className="relative my-auto">
          <div className="w-60 overflow-hidden rounded-xl border border-white/10 bg-brand-950 shadow-xl">
            <Image
              src="/logo.png"
              alt="Logo AWS RAG SAA-C03"
              width={1024}
              height={683}
              sizes="240px"
              priority
              className="h-auto w-full"
            />
          </div>
          <h1 className="mt-5 max-w-md text-2xl font-semibold leading-snug tracking-tight">
            Ôn thi AWS SAA-C03 có căn cứ, từng bước một.
          </h1>
          <p className="mt-2 max-w-md text-xs leading-relaxed text-brand-100 sm:text-sm">
            Hỏi đáp dựa trên tài liệu gốc, trích dẫn tới đúng trang, luyện đề theo bốn lĩnh
            vực của blueprint và theo dõi tiến bộ của bạn.
          </p>
          <ul className="mt-4 space-y-2 text-xs text-brand-50 sm:text-sm">
            <li className="flex items-start gap-2.5">
              <CheckBullet />
              Câu trả lời kèm trích dẫn bấm được tới tài liệu và số trang.
            </li>
            <li className="flex items-start gap-2.5">
              <CheckBullet />
              Hai chế độ: trả lời nhanh hoặc giải thích từng bước có kiểm chứng.
            </li>
            <li className="flex items-start gap-2.5">
              <CheckBullet />
              Luyện đề theo lĩnh vực, chấm điểm ngay và lưu lịch sử làm bài.
            </li>
          </ul>
        </div>
        <p className="relative text-xs text-brand-200">
          Đồ án tốt nghiệp · Chatbot RAG luyện thi AWS SAA-C03
        </p>
      </section>

      <section className="flex h-full items-center justify-center overflow-y-auto bg-surface px-4 py-3 sm:px-6">
        <div className="w-full max-w-[400px]">
          <div className="mb-3 lg:hidden">
            <div className="mx-auto w-28 overflow-hidden rounded-xl bg-brand-950">
              <Image
                src="/logo.png"
                alt="Logo AWS RAG SAA-C03"
                width={1024}
                height={683}
                sizes="112px"
                priority
                className="h-auto w-full"
              />
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-5">
            <h2 className="text-lg font-semibold tracking-tight text-brand-900">
              {mode === "signin"
                ? "Đăng nhập để tiếp tục"
                : mode === "signup"
                  ? "Đăng ký tài khoản học tập"
                  : "Quên mật khẩu"}
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              {mode === "signin"
                ? "Dùng email và mật khẩu hoặc tài khoản Google của bạn."
                : mode === "signup"
                  ? "Điền thông tin cá nhân để nhận thư kích hoạt tài khoản qua Gmail."
                  : "Nhập email đã đăng ký để nhận liên kết đặt lại mật khẩu."}
            </p>

            {mode !== "forgot" ? (
              <div
                role="tablist"
                aria-label="Chọn hình thức đăng nhập"
                className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-surface p-1 text-xs"
              >
                <button
                  role="tab"
                  aria-selected={mode === "signin"}
                  type="button"
                  onClick={() => switchMode("signin")}
                  className={`rounded-md px-3 py-1.5 font-medium transition-colors ${mode === "signin"
                    ? "bg-white text-brand-800 shadow-sm"
                    : "text-muted hover:text-brand-700"
                    }`}
                >
                  Đăng nhập
                </button>
                <button
                  role="tab"
                  aria-selected={mode === "signup"}
                  type="button"
                  onClick={() => switchMode("signup")}
                  className={`rounded-md px-3 py-1.5 font-medium transition-colors ${mode === "signup"
                    ? "bg-white text-brand-800 shadow-sm"
                    : "text-muted hover:text-brand-700"
                    }`}
                >
                  Đăng ký
                </button>
              </div>
            ) : null}

            <form onSubmit={handleSubmit} className="mt-3 space-y-2.5" noValidate>
              {mode === "signup" ? (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="full-name">Họ và tên *</Label>
                    <Input
                      id="full-name"
                      name="fullName"
                      type="text"
                      autoComplete="name"
                      placeholder="Nguyễn Văn A"
                      value={fullName}
                      onChange={(event) => setFullName(event.target.value)}
                      className="py-1.5 text-xs sm:text-sm"
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="phone">Số điện thoại *</Label>
                    <Input
                      id="phone"
                      name="phone"
                      type="tel"
                      autoComplete="tel"
                      inputMode="tel"
                      placeholder="0912 345 678"
                      value={phone}
                      onChange={(event) => setPhone(event.target.value)}
                      className="py-1.5 text-xs sm:text-sm"
                      required
                    />
                  </div>
                </div>
              ) : null}

              <div>
                <Label htmlFor="email">Email *</Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="ban@gmail.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="py-1.5 text-xs sm:text-sm"
                  required
                />
              </div>

              {mode !== "forgot" ? (
                <div className={mode === "signup" ? "grid gap-2.5 sm:grid-cols-2" : ""}>
                  <div>
                    <div className="flex items-center justify-between">
                      <Label htmlFor="password">Mật khẩu *</Label>
                      {mode === "signin" ? (
                        <button
                          type="button"
                          onClick={() => switchMode("forgot")}
                          className="mb-1 text-xs font-medium text-brand-700 hover:text-brand-900 hover:underline"
                        >
                          Quên mật khẩu?
                        </button>
                      ) : null}
                    </div>
                    <div className="relative">
                      <Input
                        id="password"
                        name="password"
                        type={showPassword ? "text" : "password"}
                        autoComplete={mode === "signin" ? "current-password" : "new-password"}
                        placeholder="Tối thiểu 6 ký tự"
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        className="py-1.5 pr-12 text-xs sm:text-sm"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((value) => !value)}
                        className="absolute inset-y-0 right-0 px-2.5 text-[11px] font-medium text-brand-700 hover:text-brand-900"
                        aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                      >
                        {showPassword ? "Ẩn" : "Hiện"}
                      </button>
                    </div>
                  </div>

                  {mode === "signup" ? (
                    <div>
                      <Label htmlFor="confirm-password">Xác nhận mật khẩu *</Label>
                      <Input
                        id="confirm-password"
                        name="confirmPassword"
                        type={showPassword ? "text" : "password"}
                        autoComplete="new-password"
                        placeholder="Nhập lại mật khẩu"
                        value={confirmPassword}
                        onChange={(event) => setConfirmPassword(event.target.value)}
                        className="py-1.5 text-xs sm:text-sm"
                        required
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}

              {error ? (
                <p role="alert" className="rounded-lg bg-danger-soft px-3 py-1.5 text-xs text-danger">
                  {error}
                </p>
              ) : null}
              {notice ? (
                <p
                  role="status"
                  className="rounded-lg bg-success-soft px-3 py-1.5 text-xs text-success"
                >
                  {notice}
                </p>
              ) : null}

              <Button type="submit" size="sm" className="w-full" disabled={busy}>
                {busy
                  ? "Đang xử lý..."
                  : mode === "signin"
                    ? "Đăng nhập"
                    : mode === "signup"
                      ? "Tạo tài khoản & nhận thư xác nhận"
                      : "Gửi liên kết đặt lại mật khẩu"}
              </Button>

              {mode === "forgot" ? (
                <button
                  type="button"
                  onClick={() => switchMode("signin")}
                  className="w-full py-0.5 text-center text-xs font-medium text-brand-700 hover:text-brand-900 hover:underline"
                >
                  Quay lại đăng nhập
                </button>
              ) : null}
            </form>

            {mode !== "forgot" ? (
              <div className="mt-3">
                <div className="relative flex items-center justify-center">
                  <div className="w-full border-t border-line" />
                  <span className="bg-white px-3 text-[11px] text-muted">hoặc</span>
                  <div className="w-full border-t border-line" />
                </div>

                <a
                  href={googleLoginHref}
                  aria-disabled={busy}
                  className={`mt-2.5 flex w-full items-center justify-center gap-2.5 rounded-lg border border-line bg-white px-3 py-2 text-xs font-medium text-brand-900 shadow-xs transition-colors hover:bg-surface sm:text-sm ${
                    busy ? "pointer-events-none opacity-60" : ""
                  }`}
                >
                  <GoogleIcon />
                  Tiếp tục với Google (Gmail)
                </a>
              </div>
            ) : null}
          </div>
          <p className="mt-2 text-center text-[11px] text-muted">
            Bằng việc tiếp tục, bạn đồng ý dùng tài khoản cho mục đích học tập của đồ án.
          </p>
        </div>
      </section>
    </main>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 shrink-0">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

function CheckBullet() {
  return (
    <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-white/15">
      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className="size-3.5">
        <path
          d="m5 10.5 3 3 7-7"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-surface text-sm text-muted">
          Đang tải trang đăng nhập...
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
