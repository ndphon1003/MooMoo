# MooMoo

Trợ lý AI đặt món theo nhóm và chia bill (MoMo Techday 2027).

## Cấu trúc

- `apps/web`: API (Next.js) và database (`apps/web/prisma`); app di động gọi API này
- `mobile`: app di động Kotlin Multiplatform (Android + iOS), xem [mobile/README.md](mobile/README.md)
- `packages/core`: logic tiền (chia bill, công nợ), chỉ dùng số nguyên VND
- `infra`: hạ tầng AWS (CDK), chỉ dùng khi phát hành, xem [infra/README.md](infra/README.md)
- `docker-compose.yml`: Postgres chạy trên máy để code hằng ngày

## Chạy trên máy (không tốn tiền AWS)

Cần: Node 22, Docker Desktop (hoặc Docker Engine), `corepack enable` để có pnpm.

```bash
pnpm local:setup                  # cài thư viện, tạo apps/web/.env.local, bật Postgres
pnpm --filter web db:migrate      # tạo bảng trong database local
pnpm --filter web db:seed         # thêm 3 tài khoản demo và 1 nhóm
pnpm dev                          # http://localhost:3000
```

Kiểm tra: http://localhost:3000/api/health trả về `"database": true, "storage": "local", "ai": "mock"`.

| Lệnh               | Việc                                     |
| ------------------ | ---------------------------------------- |
| `pnpm local:up`    | Bật Postgres (sau khi khởi động lại máy) |
| `pnpm local:down`  | Tắt Postgres, giữ dữ liệu                |
| `pnpm local:reset` | Xóa sạch dữ liệu và bật lại              |

Khi chạy local:

- **Database**: Postgres 16 trong Docker, `postgresql://moomoo:moomoo@localhost:5432/moomoo`
- **Ảnh** (`STORAGE_DRIVER=local`): lưu vào `apps/web/.uploads/`
- **AI** (`AI_PROVIDER=mock`): trả lời mẫu, không gọi AWS. Muốn thử AI thật thì đổi thành `bedrock` trong `apps/web/.env.local` và đăng nhập AWS bằng tài khoản của mình (`aws sso login` hoặc `aws configure`); mỗi lần gọi tính tiền theo lượt.

## Kiểm tra code

```bash
pnpm check   # lint, format, typecheck, test: giống CI
pnpm format  # tự sửa định dạng
```

CI chạy các bước này cùng build web và `cdk synth` trên mỗi PR và mỗi push lên `main`.

## Phát hành lên AWS

Code trên `main` không tự lên AWS. Chỉ khi phát hành một phiên bản (GitHub Release với tag `v0.1.0`, `v1.0.0`…) và mọi kiểm tra đạt, bản đó mới được deploy. Chi tiết và lịch tiết kiệm chi phí ở [infra/README.md](infra/README.md).
