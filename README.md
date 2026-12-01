# MooMoo

Trợ lý AI đặt món theo nhóm và chia bill, bài dự thi MoMo Techday 2027.

Cả nhóm tạo plan và nhắn món muốn ăn, AI đọc chat và menu để gom thành một đơn. Khi có hóa đơn, chụp ảnh bill, AI ghép từng dòng với đơn và báo chỗ lệch, rồi app chia tiền (đã tính voucher, phí ship), bù trừ công nợ và để mọi người trả nhau qua MoMo.

## Kiến trúc

```
App di động (Kotlin Multiplatform, Android + iOS)
        │  HTTPS / JSON
        ▼
API Next.js (apps/api) ──► Postgres trên Supabase (local: Docker)
        ├──► Ảnh bill: S3 (local: thư mục .uploads/)
        └──► AI: Bedrock Claude (local: mock)
```

- Server là nơi duy nhất quyết định chia tiền. App chỉ hiển thị và gửi lựa chọn của người dùng.
- Tiền luôn là số nguyên VND (cột `BIGINT`, `bigint` bên TypeScript, `Long` bên Kotlin), không dùng số thực.

## Cấu trúc repo

| Thư mục              | Nội dung                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------ |
| `mobile/`            | App Kotlin Multiplatform + Compose Multiplatform, xem [mobile/README.md](mobile/README.md) |
| `apps/api/`          | API (Next.js) cho app: route trong `app/api`, logic theo tính năng trong `src/features`    |
| `apps/api/prisma/`   | Schema database và migration, xem [apps/api/prisma/README.md](apps/api/prisma/README.md)   |
| `infra/`             | Hạ tầng AWS (CDK), chỉ dùng khi phát hành, xem [infra/README.md](infra/README.md)          |
| `.github/workflows/` | CI cho mỗi PR và workflow phát hành                                                        |
| `docker-compose.yml` | Postgres chạy trên máy để code hằng ngày                                                   |

## Chạy trên máy (không tốn tiền AWS)

Cần: Node 22, Docker Desktop (hoặc Docker Engine), `corepack enable` để có pnpm.

```bash
pnpm local:setup                  # cài thư viện, tạo apps/api/.env.local, bật Postgres
pnpm --filter api db:migrate      # tạo bảng trong Postgres local
pnpm dev                          # API ở http://localhost:3000
```

Kiểm tra: http://localhost:3000/api/health trả về `"database": true, "storage": "local", "ai": "mock"`.

Schema (31 bảng + 3 view công nợ) và migration ở [apps/api/prisma](apps/api/prisma/README.md).

Sau đó chạy app Android trên emulator theo [mobile/README.md](mobile/README.md). Bản debug tự gọi API ở máy bạn.

| Lệnh               | Việc                                     |
| ------------------ | ---------------------------------------- |
| `pnpm local:up`    | Bật Postgres (sau khi khởi động lại máy) |
| `pnpm local:down`  | Tắt Postgres, giữ dữ liệu                |
| `pnpm local:reset` | Xóa sạch dữ liệu và bật lại              |

Khi chạy local:

- **Database**: Postgres 16 trong Docker, `postgresql://moomoo:moomoo@localhost:5432/moomoo` (mật khẩu chỉ dùng trên máy, không phải bí mật). Bản online dùng Supabase.
- **Ảnh** (`STORAGE_DRIVER=local`): lưu vào `apps/api/.uploads/`. Muốn lưu trên Cloudinary thì đặt `STORAGE_DRIVER=cloudinary` và `CLOUDINARY_URL=cloudinary://<api_key>:<api_secret>@<cloud_name>` cho tiến trình API (ảnh lưu dạng private, không commit key)
- **AI** (`AI_PROVIDER=mock`): trả lời mẫu, không gọi AWS. Muốn thử AI thật thì đổi thành `bedrock` trong `apps/api/.env.local` và đăng nhập AWS (`aws configure` hoặc chạy trong CloudShell); mỗi lần gọi tính tiền theo lượt. Hoặc đặt `AI_PROVIDER=openai` và `OPENAI_API_KEY` (mặc định model `gpt-4.1-mini`, đổi bằng `OPENAI_MODEL`); chỉ đặt key cho tiến trình API, không bao giờ commit hay đưa vào app Android.

## Kiểm tra code

```bash
pnpm check   # lint, format, typecheck, test: giống CI
pnpm format  # tự sửa định dạng
```

Phần Kotlin kiểm tra bằng Gradle trong `mobile/` (xem [mobile/README.md](mobile/README.md)).

CI chạy trên mỗi PR: phần TypeScript (gồm build API, kiểm tra migration khớp schema, `cdk synth`) và, khi PR sửa `mobile/`, test Kotlin, Android lint và build APK.

## Phát hành

Code trên `main` không tự lên AWS. Chỉ khi phát hành một phiên bản (GitHub Release với tag `v0.1.0`, `v1.0.0`…) và mọi kiểm tra đạt, API mới được deploy và APK được đính kèm vào trang Release. Cách tạo hạ tầng lần đầu, lịch tiết kiệm chi phí và trần tiêu tiền ở [infra/README.md](infra/README.md).

## Làm việc cùng nhau

Quy ước nhánh, PR và các quy tắc chi phí ở [CONTRIBUTING.md](CONTRIBUTING.md). Việc cần làm nằm ở tab Issues: 10 epic theo module (#38 đến #47), task có độ ưu tiên P0/P1/P2, chia vào milestone M2 Luồng chính và M3 Hoàn thiện & nộp bài.
