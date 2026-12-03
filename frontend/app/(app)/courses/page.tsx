"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/AuthProvider";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Spinner,
} from "@/components/ui";
import { apiRequest, resolveCourseMediaUrl } from "@/lib/api";
import type { CourseList, CourseSummary } from "@/lib/types";

export default function CoursesCatalogPage() {
  const { isAdmin } = useAuth();
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let ignore = false;
    apiRequest<CourseList>("/courses")
      .then((data) => {
        if (ignore) {
          return;
        }
        setCourses(data.items);
        setError(null);
      })
      .catch((caught: unknown) => {
        if (ignore) {
          return;
        }
        setError(caught instanceof Error ? caught.message : "Không tải được danh sách khóa học.");
      })
      .finally(() => {
        if (!ignore) {
          setLoading(false);
        }
      });
    return () => {
      ignore = true;
    };
  }, [reloadKey]);

  const retry = () => {
    setLoading(true);
    setError(null);
    setReloadKey((v) => v + 1);
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Khóa học trực tuyến"
        description="Học theo lộ trình từng Module và Phần học bài bản, kết hợp Video, Âm thanh, tài liệu đọc, bài kiểm tra và Trợ lý Chatbot RAG hỗ trợ trực tiếp."
        actions={
          isAdmin ? (
            <Link
              href="/admin?tab=courses"
              className="inline-flex min-h-9 items-center rounded-lg border border-line bg-white px-3.5 text-sm font-medium text-brand-800 hover:border-brand-300 hover:bg-brand-50"
            >
              Quản lý khóa học (Admin)
            </Link>
          ) : undefined
        }
      />

      {loading ? (
        <div className="flex justify-center py-16">
          <Spinner label="Đang tải danh sách khóa học..." />
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={retry} />
      ) : courses.length === 0 ? (
        <EmptyState
          title="Chưa có khóa học nào được mở"
          description={
            isAdmin
              ? "Bạn có thể vào mục Quản trị → Quản lý khóa học để tạo khóa học đầu tiên cho học viên."
              : "Quản trị viên chưa xuất bản khóa học nào. Vui lòng quay lại sau."
          }
          action={
            isAdmin ? (
              <Link
                href="/admin?tab=courses"
                className="inline-flex min-h-10 items-center rounded-lg bg-brand-700 px-4 text-sm font-medium text-white hover:bg-brand-600"
              >
                + Tạo khóa học mới
              </Link>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {courses.map((course) => {
            const thumb = resolveCourseMediaUrl(course.thumbnail_url);
            const hasStarted = course.completed_lessons > 0;
            const isFinished =
              course.lesson_count > 0 && course.completed_lessons >= course.lesson_count;

            return (
              <Card key={course.id} className="flex flex-col overflow-hidden p-0">
                <div className="relative h-36 w-full overflow-hidden border-b border-line bg-brand-900">
                  {thumb ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={thumb}
                      alt={course.title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col justify-between bg-gradient-to-br from-brand-800 to-brand-950 p-4 text-white">
                      <span className="inline-flex w-fit rounded-md bg-white/15 px-2 py-0.5 text-xs font-medium">
                        AWS SAA-C03 Course
                      </span>
                      <p className="line-clamp-2 text-sm font-semibold text-white/95">
                        {course.title}
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex flex-1 flex-col gap-3 p-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="brand">{course.module_count} Module</Badge>
                    <Badge tone="muted">{course.lesson_count} bài học</Badge>
                    {course.require_sequential ? (
                      <Badge tone="accent">Học tuần tự</Badge>
                    ) : null}
                  </div>

                  <div>
                    <h2 className="line-clamp-2 text-base font-semibold text-brand-900">
                      {course.title}
                    </h2>
                    {course.description ? (
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">
                        {course.description}
                      </p>
                    ) : null}
                  </div>

                  <div className="mt-auto space-y-2 pt-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted">
                        Tiến độ: {course.completed_lessons}/{course.lesson_count} bài
                      </span>
                      <span className="font-semibold text-brand-900">
                        {course.progress_percent}%
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-surface">
                      <div
                        className="h-full rounded-full bg-success transition-all duration-300"
                        style={{ width: `${course.progress_percent}%` }}
                      />
                    </div>

                    <div className="pt-2">
                      <Link href={`/courses/${course.id}`} className="block">
                        <Button className="w-full" size="sm">
                          {isFinished
                            ? "Xem lại khóa học"
                            : hasStarted
                              ? "Tiếp tục học →"
                              : "Bắt đầu học →"}
                        </Button>
                      </Link>
                    </div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
