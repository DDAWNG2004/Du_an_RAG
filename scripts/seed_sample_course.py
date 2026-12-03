"""Seed 1 khóa học mẫu kiểu Coursera vào Supabase (chỉ chạy nếu bảng courses đang rỗng)."""

from __future__ import annotations

import os
import sys
from pathlib import Path

from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "backend"))
load_dotenv(REPO_ROOT / ".env")

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb


def main() -> None:
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError("Thiếu DATABASE_URL trong .env")

    with psycopg.connect(url) as conn:
        conn.row_factory = dict_row
        existing = conn.execute("SELECT count(*) AS cnt FROM public.courses").fetchone()
        if existing and int(existing["cnt"]) > 0:
            print(f"Đã có sẵn {existing['cnt']} khóa học trong CSDL, bỏ qua seed.")
            return

        course = conn.execute(
            """
            INSERT INTO public.courses (
                title, description, is_published,
                require_sequential, require_media_watch, min_watch_percent
            )
            VALUES (%s, %s, true, true, true, 80)
            RETURNING id
            """,
            (
                "Lộ trình chinh phục AWS SAA-C03 từ cơ bản đến nâng cao",
                "Khóa học thực chiến theo chuẩn đề thi AWS Certified Solutions Architect – Associate, chia theo từng Module và Phần học có đề mục, kết hợp Video, tài liệu đọc, bài kiểm tra tự tạo và Chatbot RAG hỗ trợ trực tiếp.",
            ),
        ).fetchone()
        assert course is not None
        course_id = course["id"]

        # Module 1
        m1 = conn.execute(
            """
            INSERT INTO public.course_modules (course_id, title, position)
            VALUES (%s, %s, 0)
            RETURNING id
            """,
            (course_id, "Module 1: Bảo mật IAM & Mạng Amazon VPC"),
        ).fetchone()
        assert m1 is not None

        # Section 1.1
        s1 = conn.execute(
            """
            INSERT INTO public.course_sections (module_id, title, position)
            VALUES (%s, %s, 0)
            RETURNING id
            """,
            (m1["id"], "Phần 1: Quản lý định danh & Phân quyền IAM"),
        ).fetchone()
        assert s1 is not None

        conn.execute(
            """
            INSERT INTO public.course_lessons (
                section_id, title, lesson_type, duration_label,
                video_source, video_url, audio_source, audio_url,
                content_markdown, position
            )
            VALUES (%s, %s, 'content', %s, 'none', NULL, 'none', NULL, %s, 0)
            """,
            (
                s1["id"],
                "Bài 1.1: IAM Users, Groups, Roles & Nguyên tắc đặc quyền tối thiểu",
                "8 phút đọc",
                """## Mục tiêu bài học
Hiểu rõ sự khác biệt giữa **IAM User**, **IAM Group**, **IAM Policy** và **IAM Role** trong thiết kế kiến trúc bảo mật AWS (Domain 1: *Design Secure Architectures*).

### 1. Các thành phần cốt lõi của AWS IAM
- **IAM User:** Đại diện cho con người hoặc ứng dụng cần tương tác với AWS. Luôn bật **MFA** và không dùng tài khoản Root cho công việc hằng ngày.
- **IAM Group:** Gom nhóm nhiều IAM User có cùng vai trò (Admin, Developer, ReadOnly) để gắn Policy tập trung.
- **IAM Role:** Cấp quyền **tạm thời** thông qua dịch vụ **AWS STS** (*Security Token Service*) cho dịch vụ AWS (như EC2, Lambda, ECS) hoặc tài khoản AWS khác mà không cần lưu cứng Access Key.

### 2. Thực hành tốt nhất khi thi AWS SAA-C03
> Khi đề bài hỏi cách cho phép máy chủ **Amazon EC2** truy cập vào **Amazon S3** hoặc **DynamoDB** một cách an toàn nhất → Luôn chọn **tạo IAM Role và gắn (attach) vào EC2 Instance Profile**.
""",
            ),
        )

        # Section 1.2
        s2 = conn.execute(
            """
            INSERT INTO public.course_sections (module_id, title, position)
            VALUES (%s, %s, 1)
            RETURNING id
            """,
            (m1["id"], "Phần 2: Thiết kế mạng Amazon VPC & Kiểm tra chương 1"),
        ).fetchone()
        assert s2 is not None

        conn.execute(
            """
            INSERT INTO public.course_lessons (
                section_id, title, lesson_type, duration_label,
                video_source, video_url, audio_source, audio_url,
                content_markdown, position
            )
            VALUES (%s, %s, 'content', %s, 'none', NULL, 'none', NULL, %s, 0)
            """,
            (
                s2["id"],
                "Bài 1.2: So sánh Security Group và Network ACL trong Amazon VPC",
                "10 phút đọc",
                """## So sánh Security Group (SG) và Network ACL (NACL)

| Tiêu chí | Security Group (SG) | Network ACL (NACL) |
| :--- | :--- | :--- |
| **Phạm vi áp dụng** | Cấp độ Instance / Elastic Network Interface (ENI) | Cấp độ toàn bộ Subnet |
| **Loại quy tắc** | Chỉ hỗ trợ quy tắc **Allow** | Hỗ trợ cả **Allow** và **Deny** (chặn IP cụ thể) |
| **Trạng thái** | **Stateful** (tự động cho phép lưu lượng phản hồi) | **Stateless** (phải khai báo cả Inbound và Outbound) |
| **Thứ tự đánh giá** | Đánh giá tất cả quy tắc trước khi quyết định | Đánh giá theo số thứ tự từ nhỏ đến lớn |

### Lưu ý khi ôn thi
- Cần **chặn một địa chỉ IP cụ thể** đang tấn công ở tầng VPC → Chọn **Network ACL với quy tắc Deny**.
- Máy chủ trong **Private Subnet** cần tải bản vá từ Internet nhưng không cho kết nối từ ngoài vào → Đặt **NAT Gateway** ở Public Subnet và trỏ tuyến `0.0.0.0/0` từ Private Route Table sang NAT Gateway.
""",
            ),
        )

        conn.execute(
            """
            INSERT INTO public.course_lessons (
                section_id, title, lesson_type, duration_label,
                quiz_questions, passing_score, position
            )
            VALUES (%s, %s, 'quiz', %s, %s, 70, 1)
            """,
            (
                s2["id"],
                "Bài 1.3: Bài kiểm tra cuối Module 1 (IAM & VPC)",
                "2 câu · Đạt ≥ 70%",
                Jsonb(
                    [
                        {
                            "id": "c1-q1",
                            "question": "Đội bảo mật cần chặn ngay một địa chỉ IP cụ thể (203.0.113.55) đang gửi lưu lượng tấn công vào Public Subnet ở tầng mạng VPC. Kiến trúc sư giải pháp nên cấu hình thành phần nào?",
                            "domain": "Secure",
                            "options": [
                                {"label": "A", "text": "Thêm quy tắc Deny vào Security Group của EC2"},
                                {"label": "B", "text": "Thêm quy tắc Deny có độ ưu tiên cao vào Network ACL của Subnet"},
                                {"label": "C", "text": "Gỡ bỏ Internet Gateway khỏi VPC"},
                                {"label": "D", "text": "Thay đổi CIDR block của Subnet"},
                            ],
                            "correct_answers": ["B"],
                            "explanation": "**Security Group** chỉ hỗ trợ quy tắc Allow. Để chặn một địa chỉ IP cụ thể ở tầng VPC cần dùng quy tắc **Deny** trên **Network ACL**.",
                        },
                        {
                            "id": "c1-q2",
                            "question": "Những thực hành nào sau đây là chuẩn bảo mật tốt nhất cho tài khoản AWS Root User? (Chọn 2 đáp án)",
                            "domain": "Secure",
                            "options": [
                                {"label": "A", "text": "Bật xác thực đa yếu tố (MFA) cho tài khoản Root"},
                                {"label": "B", "text": "Tạo Access Key của Root để chạy pipeline CI/CD"},
                                {"label": "C", "text": "Không tạo hoặc xóa bỏ Access Key của tài khoản Root"},
                                {"label": "D", "text": "Chia sẻ tài khoản Root cho đội vận hành"},
                                {"label": "E", "text": "Tắt AWS CloudTrail để tiết kiệm chi phí"},
                            ],
                            "correct_answers": ["A", "C"],
                            "explanation": "Tài khoản **Root User** phải luôn được bật **MFA (A)** và **không sử dụng Access Key (C)**.",
                        },
                    ]
                ),
            ),
        )

        # Module 2
        m2 = conn.execute(
            """
            INSERT INTO public.course_modules (course_id, title, position)
            VALUES (%s, %s, 1)
            RETURNING id
            """,
            (course_id, "Module 2: Lưu trữ Amazon S3 & Tối ưu chi phí"),
        ).fetchone()
        assert m2 is not None

        s3 = conn.execute(
            """
            INSERT INTO public.course_sections (module_id, title, position)
            VALUES (%s, %s, 0)
            RETURNING id
            """,
            (m2["id"], "Phần 1: Các lớp lưu trữ S3 & Kiểm tra tổng hợp"),
        ).fetchone()
        assert s3 is not None

        conn.execute(
            """
            INSERT INTO public.course_lessons (
                section_id, title, lesson_type, duration_label,
                video_source, video_url, content_markdown, position
            )
            VALUES (%s, %s, 'content', %s, 'none', NULL, %s, 0)
            """,
            (
                s3["id"],
                "Bài 2.1: Chiến lược chọn lớp lưu trữ Amazon S3 tối ưu chi phí",
                "7 phút đọc",
                """## Bảng chọn nhanh lớp lưu trữ Amazon S3 (Domain 4: Cost-Optimized)

- **S3 Standard:** Dữ liệu truy cập thường xuyên, độ trễ mili-giây, độ bền 11 số 9 (`99.999999999%`).
- **S3 Intelligent-Tiering:** Dữ liệu có tần suất truy cập **thay đổi hoặc không thể dự đoán** (tự động chuyển tầng, không phí truy xuất).
- **S3 Glacier Instant Retrieval:** Dữ liệu ít truy cập (1 lần/quý) nhưng khi cần phải **truy xuất ngay trong vài mili-giây**.
- **S3 Glacier Deep Archive:** Lưu trữ dài hạn 7–10 năm với chi phí thấp nhất, thời gian khôi phục 12–48 giờ.
""",
            ),
        )

        conn.execute(
            """
            INSERT INTO public.course_lessons (
                section_id, title, lesson_type, duration_label,
                quiz_questions, passing_score, position
            )
            VALUES (%s, %s, 'quiz', %s, %s, 70, 1)
            """,
            (
                s3["id"],
                "Bài 2.2: Bài kiểm tra cuối Module 2 (Amazon S3)",
                "1 câu · Đạt ≥ 70%",
                Jsonb(
                    [
                        {
                            "id": "c2-q1",
                            "question": "Một bệnh viện cần lưu trữ hồ sơ ảnh y tế ít khi truy cập (vài tháng/lần) nhưng khi bác sĩ yêu cầu phải mở được trong vòng vài mili-giây với chi phí lưu trữ thấp nhất. Lớp Amazon S3 nào phù hợp nhất?",
                            "domain": "Cost-Optimized",
                            "options": [
                                {"label": "A", "text": "Amazon S3 Standard"},
                                {"label": "B", "text": "Amazon S3 Glacier Instant Retrieval"},
                                {"label": "C", "text": "Amazon S3 Glacier Flexible Retrieval"},
                                {"label": "D", "text": "Amazon S3 Glacier Deep Archive"},
                            ],
                            "correct_answers": ["B"],
                            "explanation": "**S3 Glacier Instant Retrieval** được thiết kế riêng cho dữ liệu hiếm khi truy cập nhưng yêu cầu thời gian lấy dữ liệu tính bằng mili-giây với chi phí thấp nhất.",
                        }
                    ]
                ),
            ),
        )

        conn.commit()
        print("Đã tạo khóa học mẫu AWS SAA-C03 thành công! Course ID:", course_id)


if __name__ == "__main__":
    main()
