"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useAuth } from "@/components/AuthProvider";
import { cn } from "@/components/ui";
import { savePreferences, usePreferences } from "@/lib/preferences";
import type { ThemeMode } from "@/lib/types";

interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
  adminOnly?: boolean;
}

function ChatIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="size-5">
      <path
        d="M4 5.5h16v10H9l-4.5 3.5v-3.5H4z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M8 9.5h8M8 12.5h5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function QuizIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="size-5">
      <path
        d="M7 4h10a1.5 1.5 0 0 1 1.5 1.5v14A1.5 1.5 0 0 1 17 21H7a1.5 1.5 0 0 1-1.5-1.5v-14A1.5 1.5 0 0 1 7 4z"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path
        d="m8.5 11.5 2 2 4-4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M9 17h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function HistoryIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="size-5">
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.6" />
      <path d="M12 7.5V12l3 2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function SettingsIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="size-5">
      <path
        d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path
        d="M19 13.5v-3l-2-.6a7 7 0 0 0-.8-1.8l1-1.9-2.1-2.1-1.9 1a7 7 0 0 0-1.8-.8l-.6-2h-3l-.6 2a7 7 0 0 0-1.8.8l-1.9-1-2.1 2.1 1 1.9a7 7 0 0 0-.8 1.8l-2 .6v3l2 .6a7 7 0 0 0 .8 1.8l-1 1.9 2.1 2.1 1.9-1a7 7 0 0 0 1.8.8l.6 2h3l.6-2a7 7 0 0 0 1.8-.8l1.9 1 2.1-2.1-1-1.9a7 7 0 0 0 .8-1.8z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CourseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="size-5">
      <path
        d="M3 8.5 12 4l9 4.5-9 4.5-9-4.5z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M6.5 10.5v5.5c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5v-5.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function AdminIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="size-5">
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

const NAV_ITEMS: NavItem[] = [
  { href: "/chat", label: "Hỏi đáp", icon: <ChatIcon /> },
  { href: "/courses", label: "Khóa học", icon: <CourseIcon /> },
  { href: "/quiz", label: "Luyện đề", icon: <QuizIcon /> },
  { href: "/history", label: "Lịch sử", icon: <HistoryIcon /> },
  { href: "/settings", label: "Cài đặt", icon: <SettingsIcon /> },
  { href: "/admin", label: "Quản trị", icon: <AdminIcon />, adminOnly: true },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { user, isAdmin } = useAuth();
  const items = NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);
  const isCoursePlayer = pathname.startsWith("/courses/");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  return (
    <div
      className={cn(
        "min-h-dvh transition-[padding] duration-200",
        sidebarCollapsed ? "lg:pl-[76px]" : "lg:pl-64",
      )}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-brand-800 focus:shadow-lg"
      >
        Bỏ qua điều hướng
      </a>

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-30 hidden flex-col bg-brand-800 transition-[width] duration-200 lg:flex",
          sidebarCollapsed ? "w-[76px]" : "w-64",
        )}
      >
        {/* Nút thu gọn / mở rộng thanh sidebar ngay bên cạnh thanh sidebar */}
        <button
          type="button"
          onClick={() => setSidebarCollapsed((v) => !v)}
          aria-label={sidebarCollapsed ? "Mở rộng thanh điều hướng" : "Thu gọn thanh điều hướng"}
          title={sidebarCollapsed ? "Mở rộng thanh điều hướng" : "Thu gọn chỉ hiển thị biểu tượng"}
          className="absolute -right-3.5 top-5 z-40 flex size-7 items-center justify-center rounded-full border border-line bg-white text-brand-800 shadow-sm transition-colors hover:border-brand-400 hover:bg-brand-50"
        >
          <svg
            viewBox="0 0 20 20"
            fill="none"
            aria-hidden="true"
            className={cn("size-4 transition-transform duration-200", sidebarCollapsed && "rotate-180")}
          >
            <path
              d="M12.5 5 7.5 10l5 5"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        <Link
          href="/chat"
          className={cn(
            "block overflow-hidden border-b border-white/10 transition-all",
            sidebarCollapsed ? "px-2.5 py-3.5" : "px-4 py-4",
          )}
          aria-label="Trang hỏi đáp"
          title="AWS SAA-C03 RAG"
        >
          <span
            className={cn(
              "block overflow-hidden rounded-lg border border-white/10 bg-brand-950 transition-all",
              sidebarCollapsed ? "h-11" : "h-24",
            )}
          >
            <Image
              src="/logo.png"
              alt="Logo AWS RAG SAA-C03"
              width={1536}
              height={1024}
              priority
              className="h-full w-full object-cover object-center"
            />
          </span>
        </Link>
        <nav
          aria-label="Điều hướng chính"
          className={cn("flex flex-1 flex-col gap-1 py-4", sidebarCollapsed ? "px-2" : "px-3")}
        >
          {items.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                title={item.label}
                className={cn(
                  "flex items-center rounded-lg py-2.5 text-sm font-medium transition-colors",
                  sidebarCollapsed ? "justify-center px-2" : "gap-3 px-3",
                  active
                    ? "bg-white/15 text-white"
                    : "text-brand-100 hover:bg-white/10 hover:text-white",
                )}
              >
                <span className="shrink-0">{item.icon}</span>
                {!sidebarCollapsed ? <span className="truncate">{item.label}</span> : null}
              </Link>
            );
          })}
        </nav>
        <div
          className={cn(
            "border-t border-white/10",
            sidebarCollapsed ? "flex flex-col items-center px-2 py-3.5" : "px-4 py-4",
          )}
        >
          {!sidebarCollapsed ? (
            <>
              {typeof user?.user_metadata?.full_name === "string" &&
              user.user_metadata.full_name.trim() ? (
                <p
                  className="truncate text-sm font-semibold text-white"
                  title={user.user_metadata.full_name}
                >
                  {user.user_metadata.full_name}
                </p>
              ) : null}
              <p className="truncate text-xs font-medium text-brand-100" title={user?.email ?? ""}>
                {user?.email ?? "Khách"}
              </p>
              <p className="mt-0.5 text-xs text-brand-200">
                {isAdmin ? "Quản trị viên" : "Học viên"}
              </p>
            </>
          ) : null}
          <SignOutButton
            title="Đăng xuất"
            className={cn(
              "flex items-center rounded-lg border border-white/20 text-sm text-brand-100 hover:bg-white/10 hover:text-white",
              sidebarCollapsed
                ? "size-10 justify-center p-0"
                : "mt-3 w-full justify-start gap-2 px-3 py-2",
            )}
          >
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="size-4 shrink-0">
              <path
                d="M15 16l4-4-4-4M19 12H9M12 19H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h6"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {!sidebarCollapsed ? <span>Đăng xuất</span> : null}
          </SignOutButton>
        </div>
      </aside>

      <header className="sticky top-0 z-20 border-b border-line bg-white/95 backdrop-blur">
        <div className="flex h-16 items-center justify-between gap-3 px-4 sm:px-6">
          <Link
            href="/chat"
            className="flex items-center gap-2 lg:hidden"
            aria-label="AWS SAA-C03 – Trang hỏi đáp"
          >
            <span className="block h-9 w-14 overflow-hidden rounded-md bg-brand-950">
              <Image
                src="/logo.png"
                alt="Logo AWS RAG SAA-C03"
                width={1536}
                height={1024}
                priority
                className="h-full w-full object-cover object-center"
              />
            </span>
            <span className="text-sm font-semibold text-brand-900">AWS SAA-C03</span>
          </Link>
          <p className="hidden text-sm text-muted lg:block">
            Chatbot RAG luyện thi AWS Certified Solutions Architect – Associate
          </p>
          <div className="flex items-center gap-2">
            <QuickThemeButton />
            <AccountMenu />
          </div>
        </div>
      </header>

      <main
        id="main-content"
        className={
          isCoursePlayer
            ? "w-full pb-16 lg:pb-0"
            : "mx-auto w-full max-w-6xl px-4 pb-24 pt-6 sm:px-6 lg:pb-12"
        }
      >
        {children}
      </main>

      <nav
        aria-label="Điều hướng di động"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 backdrop-blur lg:hidden"
      >
        <ul className="mx-auto flex max-w-md items-stretch justify-around">
          {items.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <li key={item.href} className="flex-1">
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium",
                    active ? "text-brand-700" : "text-muted hover:text-brand-700",
                  )}
                >
                  {item.icon}
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

function QuickThemeButton() {
  const preferences = usePreferences();
  const cycleOrder: ThemeMode[] = ["light", "dark", "system"];
  const labels: Record<ThemeMode, string> = {
    light: "Sáng",
    dark: "Tối",
    system: "Theo trình duyệt",
  };
  const nextTheme =
    cycleOrder[(cycleOrder.indexOf(preferences.theme) + 1) % cycleOrder.length];

  return (
    <button
      type="button"
      onClick={() => savePreferences({ ...preferences, theme: nextTheme })}
      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-white px-3 text-xs font-medium text-brand-900 transition-colors hover:border-brand-300"
      title={`Giao diện: ${labels[preferences.theme]} (Bấm để đổi sang ${labels[nextTheme]})`}
      aria-label={`Chế độ giao diện hiện tại: ${labels[preferences.theme]}`}
    >
      {preferences.theme === "dark" ? (
        <svg viewBox="0 0 20 20" fill="none" className="size-4 text-accent" aria-hidden="true">
          <path
            d="M16.5 11.8A6.8 6.8 0 0 1 8.2 3.5a6.8 6.8 0 1 0 8.3 8.3z"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
        </svg>
      ) : preferences.theme === "light" ? (
        <svg viewBox="0 0 20 20" fill="none" className="size-4 text-accent" aria-hidden="true">
          <circle cx="10" cy="10" r="3.5" stroke="currentColor" strokeWidth="1.6" />
          <path
            d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      ) : (
        <svg viewBox="0 0 20 20" fill="none" className="size-4 text-brand-700" aria-hidden="true">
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
      )}
      <span className="hidden sm:inline">{labels[preferences.theme]}</span>
    </button>
  );
}

function SignOutButton({
  children,
  className,
  title,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  const { signOut } = useAuth();
  const router = useRouter();
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      className={className}
      onClick={async () => {
        await signOut();
        router.replace("/login");
        router.refresh();
      }}
    >
      {children}
    </button>
  );
}

function AccountMenu() {
  const { user, profile, isAdmin, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const email = profile?.email ?? user?.email ?? "Khách";
  const fullName =
    typeof user?.user_metadata?.full_name === "string" &&
    user.user_metadata.full_name.trim()
      ? user.user_metadata.full_name.trim()
      : null;
  const displayTitle = fullName ?? email;
  const initial = displayTitle.slice(0, 1).toUpperCase();

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex items-center gap-2 rounded-full border border-line bg-white py-1 pl-1 pr-2.5 text-left transition-colors hover:border-brand-300"
        title={`Đang đăng nhập với ${email}`}
      >
        <span className="flex size-8 items-center justify-center rounded-full bg-brand-700 text-sm font-semibold text-white">
          {initial}
        </span>
        <span className="hidden max-w-[12rem] flex-col sm:flex">
          <span className="truncate text-xs font-medium text-brand-900">{displayTitle}</span>
          <span className="flex items-center gap-1 text-[11px] text-success">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
            {isAdmin ? "Quản trị viên" : "Đã đăng nhập"}
          </span>
        </span>
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className="size-4 text-muted">
          <path d="m6 8 4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-2 w-56 overflow-hidden rounded-xl border border-line bg-white py-1 shadow-lg"
        >
          <p className="truncate px-4 py-2 text-xs text-muted">{email}</p>
          <Link
            href="/settings"
            role="menuitem"
            className="block px-4 py-2 text-sm text-ink hover:bg-surface"
            onClick={() => setOpen(false)}
          >
            Cài đặt tài khoản
          </Link>
          {isAdmin ? (
            <Link
              href="/admin"
              role="menuitem"
              className="block px-4 py-2 text-sm text-ink hover:bg-surface"
              onClick={() => setOpen(false)}
            >
              Trang quản trị
            </Link>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className="block w-full px-4 py-2 text-left text-sm text-danger hover:bg-danger-soft"
            onClick={async () => {
              setOpen(false);
              await signOut();
              router.replace("/login");
              router.refresh();
            }}
          >
            Đăng xuất
          </button>
        </div>
      ) : null}
    </div>
  );
}
