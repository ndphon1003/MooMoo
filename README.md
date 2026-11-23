# MooMoo

Trợ lý AI đặt món theo nhóm và chia bill (MoMo Techday 2027).

## Cấu trúc

- `apps/web`: ứng dụng Next.js
- `infra`: hạ tầng AWS (CDK), chỉ dùng khi phát hành, xem [infra/README.md](infra/README.md)
- `docker-compose.yml`: Postgres chạy trên máy để code hằng ngày

## Chạy trên máy (không tốn tiền AWS)

Cần: Node 22, Docker Desktop (hoặc Docker Engine), `corepack enable` để có pnpm.

```bash
pnpm local:setup   # cài thư viện, tạo apps/web/.env.local từ .env.example, bật Postgres
pnpm dev           # http://localhost:3000
```

Kiểm tra: http://localhost:3000/api/health trả về `"database": true, "storage": "local", "ai": "mock"`.

| Lệnh | Việc |
|---|---|
| `pnpm local:up` | Bật Postgres (sau khi khởi động lại máy) |
| `pnpm local:down` | Tắt Postgres, giữ dữ liệu |
| `pnpm local:reset` | Xóa sạch dữ liệu và bật lại |

Khi chạy local:

- **Database**: Postgres 16 trong Docker, `postgresql://moomoo:moomoo@localhost:5432/moomoo`
- **Ảnh** (`STORAGE_DRIVER=local`): lưu vào `apps/web/.uploads/`
- **AI** (`AI_PROVIDER=mock`): trả lời mẫu, không gọi AWS. Muốn thử AI thật thì đổi thành `bedrock` trong `apps/web/.env.local` và đăng nhập AWS bằng tài khoản của mình (`aws sso login` hoặc `aws configure`); mỗi lần gọi tính tiền theo lượt.

## Phát hành lên AWS

Code trên `main` không tự lên AWS. Chỉ khi phát hành: `git push origin main:release`. Chi tiết và lịch tiết kiệm chi phí ở [infra/README.md](infra/README.md).
