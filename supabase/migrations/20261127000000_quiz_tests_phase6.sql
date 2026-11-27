-- Giai đoạn 6: Quản lý bài test (đề thi) do Admin tạo, hỗ trợ chỉnh thời gian,
-- câu hỏi nhiều phương án (A, B, C, D, E, F...) và chọn nhiều đáp án đúng.

create table if not exists public.quiz_tests (
    id uuid primary key default gen_random_uuid(),
    title text not null,
    description text,
    duration_minutes integer not null default 30 check (duration_minutes > 0 and duration_minutes <= 600),
    questions jsonb not null default '[]'::jsonb,
    created_by uuid references auth.users (id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists quiz_tests_created_idx
    on public.quiz_tests (created_at desc);

alter table public.quiz_tests enable row level security;

comment on table public.quiz_tests is
    'Danh sách bài test do Admin tạo; chỉ backend dùng khóa máy chủ đọc/ghi.';

alter table public.quiz_attempts
    add column if not exists test_id uuid references public.quiz_tests (id) on delete set null,
    add column if not exists test_title text;
