# Hạ tầng AWS của MooMoo

Hằng ngày cả đội code và chạy thử **trên máy mình** (xem [README gốc](../README.md)), không tốn tiền AWS. Chỉ tạo hạ tầng AWS khi cần bản chạy online để nộp bài, và xóa ngay sau chung kết.

Toàn bộ hạ tầng được viết bằng AWS CDK (TypeScript) trong thư mục này. Một lệnh `deploy` tạo ra:

| Thành phần               | Dịch vụ AWS                   | Ghi chú                                                           |
| ------------------------ | ----------------------------- | ----------------------------------------------------------------- |
| API (Next.js, có server) | Amplify Hosting               | Chỉ build và deploy khi push lên nhánh `release`                  |
| Cơ sở dữ liệu            | Supabase Postgres (ngoài AWS) | Connection string lưu ở Secrets Manager (`moomoo/supabase`)       |
| Ảnh menu / bill          | S3 bucket riêng tư            | App upload thẳng bằng presigned URL                               |
| Quyền gọi AI             | IAM role cho server           | Được gọi Bedrock và đọc/ghi bucket                                |
| Chặn tiêu tiền           | AWS Budgets                   | Giới hạn tháng, email cảnh báo, tự cắt AI và tắt DB khi chạm trần |

Region mặc định: `ap-southeast-1` (Singapore), cũng là region duy nhất Sandbox cho dùng. Đừng đổi.

## Tài khoản AWS Sandbox của BTC

Đội dùng tài khoản "Innovation Sandbox" do BTC cấp (đăng nhập console bằng IAM user của đội; không ghi mật khẩu vào repo hay chat). Kết quả kiểm tra ngày 24/11:

| Điều               | Thực tế                                                                                                              |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Region             | Chỉ dùng `ap-southeast-1` (Singapore). Region khác bị chặn (ví dụ Bedrock ở Sydney bị từ chối)                       |
| Bedrock            | Có các model Claude ở Singapore. Lần đầu dùng model Anthropic phải gửi form "use case details" trong Bedrock console |
| Amplify, S3, IAM   | Mở được console ở Singapore                                                                                          |
| Access key cho CLI | Có thể bị từ chối. Nếu vậy, chạy mọi lệnh bên dưới trong **AWS CloudShell** (biểu tượng `>_` trên console)           |
| AWS Budgets        | Chưa xác nhận được Sandbox có cho tạo budget không; nếu deploy lỗi ở bước budget thì báo lại trong issue             |
| Hết hạn            | Tài khoản bị **xóa sạch** khi hết thời hạn. Hỏi BTC để chắc nó còn đến sau chung kết 11/12                           |

## Cần có trước

- Một trong hai:
  - Máy của bạn: Node 22, pnpm (`corepack enable`), AWS CLI đã đăng nhập (`aws configure` với access key), kiểm tra bằng `aws sts get-caller-identity`
  - Hoặc AWS CloudShell ở region Singapore: đã có sẵn quyền của tài khoản đang đăng nhập console. Cài thêm pnpm và lấy code:
    ```bash
    sudo npm install -g corepack && corepack enable
    git clone https://github.com/RainyinSaiGon/MooMoo.git && cd MooMoo
    ```
    Repo là private nên `git clone` sẽ hỏi tài khoản GitHub: dùng tên GitHub và một token làm mật khẩu.
- Trong Bedrock console (Singapore): gửi form use case cho Anthropic nếu được hỏi, rồi thử model định dùng trong Playground một lần.

## Deploy lần đầu

```bash
pnpm install

# 1. Token để Amplify đọc repo GitHub (classic token, quyền: repo, admin:repo_hook)
#    Tạo ở https://github.com/settings/tokens rồi lưu vào Secrets Manager, KHÔNG ghi vào repo:
aws secretsmanager create-secret --name moomoo/github-token --secret-string '<token>'

# 2. Chuẩn bị CDK cho tài khoản + region (chỉ làm một lần)
pnpm --filter infra exec cdk bootstrap

# 2b. Connection string của Supabase (xem mục "Database: Supabase" bên dưới), KHÔNG ghi vào repo.
#     Dán trong CloudShell rồi xóa lịch sử lệnh, hoặc tạo secret này trong Secrets Manager console:
aws secretsmanager create-secret --name moomoo/supabase \
  --secret-string '{"DATABASE_URL":"<pooler 6543>","DIRECT_URL":"<pooler 5432>"}'

# 3. Tạo hạ tầng (vài phút).
#    alertEmail là email nhận cảnh báo chi phí, bắt buộc.
pnpm infra:deploy -c alertEmail=<email-cua-ban>
```

Khi xong, CDK in ra `WebUrl`, `AmplifyAppId`, `UploadsBucket`.

Bước cuối, để APK biết gọi API ở đâu: trên GitHub vào **Settings → Secrets and variables → Actions → Variables**, tạo biến `MOOMOO_API_URL` với giá trị `WebUrl`. Nếu thiếu biến này, workflow phát hành sẽ dừng ở bước build APK.

Mỗi lần Amplify build, `pnpm run db:deploy` tự chạy migration lên Supabase trước khi deploy code mới.

## Phát hành một bản

Code trên `main` không tự lên AWS. Khi muốn đưa bản hiện tại lên link online:

Tạo một phiên bản trên GitHub: **Releases → Draft a new release**, tạo tag mới dạng `v0.1.0` từ `main`, rồi **Publish release**.

Workflow `Release` sẽ chạy lại toàn bộ kiểm tra (TypeScript và Android) trên đúng commit đó. Chỉ khi tất cả đạt, nó mới chuyển nhánh `release` tới phiên bản này và đính kèm file APK vào trang Release. Amplify thấy nhánh `release` thay đổi và tự build, deploy API (vài phút). Nó sẽ từ chối nếu:

- tag không bắt đầu bằng `v`, hoặc là pre-release
- tag không nằm trên `main`
- đã qua hạn nộp 03/12 23:59:59 (trừ khi đặt biến repo `ALLOW_AFTER_FREEZE=true`, chỉ khi BTC cho phép)

Không ai cần quyền AWS trên GitHub, và không nên push thẳng lên nhánh `release`. Lần đầu, nếu Amplify chưa chạy, bấm **Run job** trong Amplify console hoặc:

```bash
aws amplify start-job --app-id <AmplifyAppId> --branch-name release --job-type RELEASE
```

Mở `WebUrl/api/health` trả về `"database": true, "storage": "s3", "ai": "bedrock"`. Cài APK từ trang Release lên điện thoại Android, màn hình đầu hiện "Máy chủ đang chạy".

## Lịch đề xuất để tốn ít nhất

| Khi nào          | Làm gì                                                                           |
| ---------------- | -------------------------------------------------------------------------------- |
| Đến khoảng 01/12 | Chỉ chạy local, AWS = 0 đồng                                                     |
| 01/12            | `deploy` hạ tầng, đặt `MOOMOO_API_URL`, phát hành `v0.1.0`, thử APK với API thật |
| 03/12            | Bản nộp: phát hành `v1.0.0` trước hạn, sau đó workflow tự khóa                   |
| Đến 11/12        | Giữ link chạy cho giám khảo                                                      |
| Sau 11/12        | `pnpm infra:destroy`                                                             |

Chạy khoảng 11 ngày nên tổng chi phí AWS dự kiến vài USD. Database ở Supabase gói Free nên không tính vào AWS.

## Chi phí và giới hạn tiêu tiền

Mặc định trần là **20 USD/tháng** (sửa `monthlyBudgetUsd` trong `cdk.json`, hoặc `-c monthlyBudgetUsd=10`).

| Mức                             | Chuyện gì xảy ra                                                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Đã tiêu 50% và 80%              | Email cảnh báo                                                                                                           |
| Dự báo sẽ vượt 100% trong tháng | Email cảnh báo                                                                                                           |
| Đã tiêu 100%                    | Tự động: chặn mọi lệnh gọi AI (Bedrock) và upload ảnh. API vẫn trả lời nhưng app không chạy được luồng AI. Có email báo. |

Không còn chi phí cố định theo giờ trên AWS (database đã chuyển sang Supabase). S3, Amplify và Bedrock tính theo lượng dùng, với lượng dùng của bản thi là vài USD.

**Giới hạn cần biết:** AWS chỉ cập nhật số liệu chi phí vài lần mỗi ngày (có thể trễ 8 đến 12 giờ), nên trần này không chặn tức thì. Nếu có vòng lặp gọi AI liên tục, tiền có thể vượt trần một chút trước khi bị chặn. Vì vậy code AI cũng nên tự giới hạn số lượt gọi (xem các issue AI).

Khi bị chặn, mở lại bằng cách:

```bash
# Gỡ chính sách chặn AI khỏi role (tên đầy đủ xem trong IAM console, bắt đầu bằng MooMoo-SpendingKillSwitch)
aws iam detach-role-policy --role-name <ComputeRole> --policy-arn <SpendingKillSwitch ARN>
```

Sau chung kết (11/12) nhớ chạy `destroy` (mục cuối) để không tốn thêm.

## Database: Supabase

Database online là một project Supabase ở region **Southeast Asia (Singapore)**, cùng region với Amplify. Vũ tạo project và giữ mật khẩu; không ai ghi mật khẩu hay connection string vào repo, issue hay chat.

1. Tạo project ở https://supabase.com/dashboard (gói Free, region Singapore). Lưu mật khẩu database vào trình quản lý mật khẩu.
2. **Connect → ORMs → Prisma** cho ra hai chuỗi:
   - `DATABASE_URL`: transaction pooler, cổng **6543**, có `?pgbouncer=true&connection_limit=1`. App dùng lúc chạy (serverless mở nhiều kết nối ngắn).
   - `DIRECT_URL`: session pooler, cổng **5432**. `prisma migrate` cần kết nối không qua pgbouncer. Kết nối "Direct" (`db.<ref>.supabase.co`) chỉ có IPv6, nên dùng session pooler.
3. Lưu cả hai vào secret `moomoo/supabase` (bước 2b ở trên). CDK đưa chúng vào biến môi trường của Amplify.
4. **Project Settings → Data API**: tắt Data API nếu không dùng (app chỉ nói chuyện với Postgres qua Prisma). Migration đã bật RLS cho mọi bảng nên dù Data API bật, khóa `anon` cũng không đọc được gì.

Chạy migration từ máy lên Supabase (ví dụ lần đầu, trước khi Amplify build):

```bash
cd apps/api
DATABASE_URL='<pooler 6543>' DIRECT_URL='<pooler 5432>' pnpm db:deploy
```

Không ghi hai chuỗi này vào `apps/api/.env.local` khi code hằng ngày, vì local dùng Postgres trong Docker. Gõ thẳng như trên, hoặc đặt trong một file `.env.supabase` (đã bị `.gitignore` chặn).

## Sửa hạ tầng

```bash
pnpm --filter infra diff     # xem sẽ thay đổi gì
pnpm infra:deploy            # áp dụng
```

CI chạy `cdk synth` trên mỗi PR, nên lỗi cú pháp trong `infra/` sẽ bị bắt trước khi merge.

## Đánh đổi cần biết

- **Database ở ngoài AWS.** Supabase mở ra internet (Amplify không có IP cố định). Bảo vệ bằng mật khẩu dài, TLS và RLS cho Data API. Đủ cho bản thi.
- **`DATABASE_URL` và `DIRECT_URL` hiện trong Amplify console** (mục Environment variables) và trong template CloudFormation cho ai có quyền vào tài khoản AWS. Amplify Hosting (Gen 1) không đọc thẳng Secrets Manager lúc chạy nên chưa tránh được.
- **Ảnh tự xóa sau 60 ngày** để bucket không phình ra.
- **Nếu Sandbox chặn một dịch vụ** (ví dụ Amplify hoặc Budgets): ghi vào issue "Kiểm tra AWS Sandbox và chọn nơi host", phương án dự phòng là Vercel cho API.
- **Tài khoản Sandbox bị xóa khi hết hạn**, nên mọi thứ cần giữ (code, migration, tài liệu) phải nằm trong repo, không chỉ trên AWS.

## Xóa

```bash
pnpm infra:destroy
```

Bucket ảnh được giữ lại (vài cent mỗi tháng), xóa tay trong console nếu không cần. Project Supabase không bị xóa theo; tạm dừng hoặc xóa nó trong Supabase dashboard.

## JWT authentication

Set `JWT_SECRET` (a randomly generated secret of at least 32 bytes) in the Amplify app environment before releasing authentication. The build copies it to the server-only runtime environment, not a `NEXT_PUBLIC_` variable. Do not log or commit its value. Set `DEMO_MODE=true` only for an isolated demo database; the seed password is supplied locally and is not copied into the runtime environment. Add rate limiting at the hosting edge before exposing registration/login to public traffic.

For an existing legacy schema with `orders.menu_id`, coordinate downtime and a verified backup before migration 011. Temporarily set `ORDER_SCHEMA_CUTOVER_APPROVED=true` in the Amplify build environment or the operator's migration environment only after stopping incompatible API instances. Remove the flag after deployment. Do not use raw Prisma migration commands on shared databases. Amplify's build already runs the guarded `db:deploy`; do not bypass it. A guard cannot itself stop old processes or verify a backup.
