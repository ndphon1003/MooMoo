# Hạ tầng AWS của MooMoo

Toàn bộ hạ tầng được viết bằng AWS CDK (TypeScript) trong thư mục này. Một lệnh `deploy` tạo ra:

| Thành phần | Dịch vụ AWS | Ghi chú |
|---|---|---|
| Web (Next.js, có server) | Amplify Hosting | Tự build và deploy mỗi lần push lên `main` |
| Cơ sở dữ liệu | RDS Postgres 16, `db.t4g.micro` | Mật khẩu tự sinh, lưu ở Secrets Manager (`moomoo/db`), bắt buộc TLS |
| Ảnh menu / bill | S3 bucket riêng tư | Trình duyệt upload thẳng bằng presigned URL |
| Quyền gọi AI | IAM role cho server | Được gọi Bedrock và đọc/ghi bucket |

Region mặc định: `ap-southeast-1` (Singapore). Đổi bằng `-c region=...` khi deploy, hoặc sửa `cdk.json`.

## Cần có trước

- Node 22 và pnpm (`corepack enable`)
- AWS CLI đã đăng nhập vào tài khoản Sandbox (`aws configure` hoặc `aws sso login`), kiểm tra bằng `aws sts get-caller-identity`
- Trong Bedrock console của region đã chọn: bật quyền dùng model Claude định dùng (Model access)

## Deploy lần đầu

```bash
pnpm install

# 1. Token để Amplify đọc repo GitHub (classic token, quyền: repo, admin:repo_hook)
#    Tạo ở https://github.com/settings/tokens rồi lưu vào Secrets Manager, KHÔNG ghi vào repo:
aws secretsmanager create-secret --name moomoo/github-token --secret-string '<token>'

# 2. Chuẩn bị CDK cho tài khoản + region (chỉ làm một lần)
pnpm --filter infra exec cdk bootstrap

# 3. Tạo hạ tầng (khoảng 10 phút, phần lâu nhất là RDS)
pnpm infra:deploy
```

Khi xong, CDK in ra `WebUrl`, `AmplifyAppId`, `UploadsBucket`, `DbEndpoint`, `DbSecretArn`.

Amplify không tự build lần đầu. Sau khi code đã có trên `main`, chạy:

```bash
aws amplify start-job --app-id <AmplifyAppId> --branch-name main --job-type RELEASE
```

Mở `WebUrl` sẽ thấy trang chào, và `WebUrl/api/health` trả về `"database": true, "bucket": true`. Từ đó mỗi lần push lên `main` sẽ tự deploy.

## Lấy DATABASE_URL để chạy Prisma từ máy

```bash
aws secretsmanager get-secret-value --secret-id moomoo/db --query SecretString --output text
# postgresql://moomoo_admin:<password>@<host>:5432/moomoo?sslmode=require
```

Ghi vào `apps/web/.env.local` (đã bị `.gitignore` chặn).

## Sửa hạ tầng

```bash
pnpm --filter infra diff     # xem sẽ thay đổi gì
pnpm infra:deploy            # áp dụng
```

CI chạy `cdk synth` trên mỗi PR, nên lỗi cú pháp trong `infra/` sẽ bị bắt trước khi merge.

## Đánh đổi cần biết

- **Database mở ra internet.** Server của Amplify không có IP cố định và không vào được VPC, nên RDS phải public. Bù lại: mật khẩu dài tự sinh, chỉ nhận kết nối TLS. Đủ cho bản thi; nếu làm thật thì chuyển sang RDS Proxy/VPC hoặc server chạy trong VPC.
- **`DATABASE_URL` hiện trong Amplify console** (mục Environment variables) cho ai có quyền vào tài khoản AWS.
- **Chi phí ước tính** khi chạy cả tháng: RDS micro khoảng 15 USD, còn lại (S3, Amplify, Bedrock) tính theo lượng dùng.
- **Nếu Sandbox chặn một dịch vụ** (ví dụ RDS hoặc Amplify): ghi vào issue "Kiểm tra AWS Sandbox và chọn nơi host", phương án dự phòng là Neon/Supabase cho DB và Vercel cho web.

## Xóa

```bash
pnpm --filter infra destroy
```

RDS để lại một snapshot cuối và bucket ảnh được giữ lại, xóa tay nếu không cần.
