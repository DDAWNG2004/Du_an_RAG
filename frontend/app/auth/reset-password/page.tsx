"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { Button, Input, Label } from "@/components/ui";
import { createBrowserSupabase } from "@/lib/supabase/client";

function translateResetError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("same password") || lower.includes("different from the old password")) {
    return "Mật khẩu mới phải khác mật khẩu hiện tại.";
  }
  if (lower.includes("password should be at least")) {
    return "Mật khẩu mới cần tối thiểu 6 ký tự.";
  }
  if (lower.includes("session") || lower.includes("jwt") || lower.includes("expired")) {
    return "Phiên đặt lại mật khẩu đã hết hạn. Vui lòng yêu cầu gửi lại email mới.";
  }
  return "Không cập nhật được mật khẩu. Vui lòng thử lại.";
}

export default function ResetPasswordPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [hasSession, setHasSession] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const supabase = createBrowserSupabase();
    let active = true;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) {
          return;
        }
        setHasSession(Boolean(data.session));
        setChecking(false);
      })
      .catch(() => {
        if (active) {
          setHasSession(false);
          setChecking(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    if (password.length < 6) {
      setError("Mật khẩu mới cần tối thiểu 6 ký tự.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Mật khẩu xác nhận không khớp.");
      return;
    }
    setBusy(true);
    setError(null);
    const supabase = createBrowserSupabase();
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        setError(translateResetError(updateError.message));
        return;
      }
      setDone(true);
      setTimeout(() => {
        router.replace("/chat");
        router.refresh();
      }, 1200);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6">
          <div className="mx-auto w-44 overflow-hidden rounded-xl bg-brand-950">
            <Image
              src="/logo.png"
              alt="Logo AWS RAG SAA-C03"
              width={1024}
              height={683}
              sizes="176px"
              priority
              className="h-auto w-full"
            />
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-white p-6 shadow-sm sm:p-8">
          <h1 className="text-xl font-semibold tracking-tight text-brand-900">
            Đặt lại mật khẩu mới
          </h1>
          <p className="mt-1 text-sm text-muted">
            Nhập mật khẩu mới cho tài khoản học tập AWS SAA-C03 của bạn.
          </p>

          {checking ? (
            <p className="mt-6 text-sm text-muted">Đang kiểm tra liên kết đặt lại mật khẩu...</p>
          ) : !hasSession ? (
            <div className="mt-5 space-y-4">
              <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                Liên kết đặt lại mật khẩu đã hết hạn hoặc không hợp lệ. Vui lòng yêu cầu gửi lại
                email mới.
              </p>
              <Link
                href="/login"
                className="inline-flex w-full items-center justify-center rounded-lg bg-brand-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-800"
              >
                Quay lại trang đăng nhập
              </Link>
            </div>
          ) : done ? (
            <div className="mt-5 space-y-4">
              <p
                role="status"
                className="rounded-lg bg-success-soft px-3 py-2 text-sm text-success"
              >
                Đặt lại mật khẩu thành công! Đang chuyển hướng vào trang trò chuyện...
              </p>
              <Link
                href="/chat"
                className="inline-flex w-full items-center justify-center rounded-lg bg-brand-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-800"
              >
                Vào trang trò chuyện ngay
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
              <div>
                <Label htmlFor="new-password">Mật khẩu mới</Label>
                <div className="relative">
                  <Input
                    id="new-password"
                    name="new-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Tối thiểu 6 ký tự"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className="pr-20"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    className="absolute inset-y-0 right-0 px-3 text-xs font-medium text-brand-700 hover:text-brand-900"
                  >
                    {showPassword ? "Ẩn" : "Hiện"}
                  </button>
                </div>
              </div>

              <div>
                <Label htmlFor="confirm-password">Xác nhận mật khẩu mới</Label>
                <Input
                  id="confirm-password"
                  name="confirm-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="Nhập lại mật khẩu mới"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  required
                />
              </div>

              {error ? (
                <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                  {error}
                </p>
              ) : null}

              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? "Đang cập nhật..." : "Cập nhật mật khẩu"}
              </Button>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
