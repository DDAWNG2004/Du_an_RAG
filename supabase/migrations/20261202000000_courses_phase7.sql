-- Giai đoạn 7: Hệ thống Khóa học kiểu Coursera (Course -> Module -> Section -> Lesson)
-- Hỗ trợ bài học đa phương tiện kết hợp Video (Upload/URL) + Audio (Upload/URL) + Đoạn văn Markdown,
-- hoặc bài kiểm tra trắc nghiệm tự tạo trực tiếp trong bài học, kèm khóa tuần tự và ngưỡng xem Video/Audio.

create table if not exists public.courses (
    id uuid primary key default gen_random_uuid(),
    title text not null,
    description text,
    thumbnail_url text,
    is_published boolean not null default true,
    require_sequential boolean not null default true,
    require_media_watch boolean not null default true,
    min_watch_percent integer not null default 80 check (min_watch_percent >= 1 and min_watch_percent <= 100),
    created_by uuid references auth.users (id) on delete set null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists courses_created_idx
    on public.courses (created_at desc);

create table if not exists public.course_modules (
    id uuid primary key default gen_random_uuid(),
    course_id uuid not null references public.courses (id) on delete cascade,
    title text not null,
    description text,
    position integer not null default 0,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists course_modules_course_pos_idx
    on public.course_modules (course_id, position asc, created_at asc);

create table if not exists public.course_sections (
    id uuid primary key default gen_random_uuid(),
    module_id uuid not null references public.course_modules (id) on delete cascade,
    title text not null,
    description text,
    position integer not null default 0,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists course_sections_module_pos_idx
    on public.course_sections (module_id, position asc, created_at asc);

create table if not exists public.course_lessons (
    id uuid primary key default gen_random_uuid(),
    section_id uuid not null references public.course_sections (id) on delete cascade,
    title text not null,
    lesson_type text not null default 'content' check (lesson_type in ('content', 'quiz')),
    duration_label text,
    video_source text not null default 'none' check (video_source in ('none', 'upload', 'url')),
    video_url text,
    audio_source text not null default 'none' check (audio_source in ('none', 'upload', 'url')),
    audio_url text,
    content_markdown text,
    quiz_questions jsonb not null default '[]'::jsonb,
    passing_score integer not null default 70 check (passing_score >= 1 and passing_score <= 100),
    position integer not null default 0,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists course_lessons_section_pos_idx
    on public.course_lessons (section_id, position asc, created_at asc);

create table if not exists public.course_lesson_progress (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    course_id uuid not null references public.courses (id) on delete cascade,
    lesson_id uuid not null references public.course_lessons (id) on delete cascade,
    completed boolean not null default false,
    watch_percent integer not null default 0 check (watch_percent >= 0 and watch_percent <= 100),
    quiz_score_percent numeric(5, 2),
    quiz_answers jsonb,
    completed_at timestamptz,
    updated_at timestamptz not null default now(),
    unique (user_id, lesson_id)
);

create index if not exists course_lesson_progress_user_course_idx
    on public.course_lesson_progress (user_id, course_id);

alter table public.courses enable row level security;
alter table public.course_modules enable row level security;
alter table public.course_sections enable row level security;
alter table public.course_lessons enable row level security;
alter table public.course_lesson_progress enable row level security;

comment on table public.courses is
    'Danh sách khóa học kiểu Coursera do Admin quản lý.';
comment on table public.course_modules is
    'Các Module (chương) trong khóa học.';
comment on table public.course_sections is
    'Các Phần có đề mục gom nhóm các bài học trong từng Module.';
comment on table public.course_lessons is
    'Bài học tích hợp Video/Audio/Đoạn văn hoặc bài test trắc nghiệm tự tạo.';
comment on table public.course_lesson_progress is
    'Tiến độ xem media, điểm bài test và trạng thái hoàn thành từng bài học của học viên.';
