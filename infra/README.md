# Hạ tầng AWS của MooMoo

Hằng ngày cả đội code và chạy thử **trên máy mình** (xem [README gốc](../README.md)), không tốn tiền AWS. Chỉ tạo hạ tầng AWS khi cần bản chạy online để nộp bài, và xóa ngay sau chung kết.

Toàn bộ hạ tầng được viết bằng AWS CDK (TypeScript) trong thư mục này. Một lệnh `deploy` tạo ra:

| Thành phần               | Dịch vụ AWS                     | Ghi chú                                                             |
| ------------------------ | ------------------------------- | ------------------------------------------------------------------- |
| API (Next.js, có server) | Amplify Hosting                 | Chỉ build và deploy khi push lên nhánh `release`                    |
| Cơ sở dữ liệu            | RDS Postgres 16, `db.t4g.micro` | Mật khẩu tự sinh, lưu ở Secrets Manager (`moomoo/db`), bắt buộc TLS |
| Ảnh menu / bill          | S3 bucket riêng tư              | App upload thẳng bằng presigned URL                                 |
| Quyền gọi AI             | IAM role cho server             | Được gọi Bedrock và đọc/ghi bucket                                  |
| Chặn tiêu tiền           | AWS Budgets                     | Giới hạn tháng, email cảnh báo, tự cắt AI và tắt DB khi chạm trần   |

Region mặc định: `ap-southeast-1` (Singapore), cũng là region duy nhất Sandbox cho dùng. Đừng đổi.

## Tài khoản AWS Sandbox của BTC

Đội dùng tài khoản "Innovation Sandbox" do BTC cấp (đăng nhập console bằng IAM user của đội; không ghi mật khẩu vào repo hay chat). Kết quả kiểm tra ngày 24/11:

| Điều                  | Thực tế                                                                                                              |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Region                | Chỉ dùng `ap-southeast-1` (Singapore). Region khác bị chặn (ví dụ Bedrock ở Sydney bị từ chối)                       |
| Bedrock               | Có các model Claude ở Singapore. Lần đầu dùng model Anthropic phải gửi form "use case details" trong Bedrock console |
| RDS, Amplify, S3, IAM | Mở được console ở Singapore                                                                                          |
| Access key cho CLI    | Có thể bị từ chối. Nếu vậy, chạy mọi lệnh bên dưới trong **AWS CloudShell** (biểu tượng `>_` trên console)           |
| AWS Budgets           | Chưa xác nhận được Sandbox có cho tạo budget không; nếu deploy lỗi ở bước budget thì báo lại trong issue             |
| Hết hạn               | Tài khoản bị **xóa sạch** khi hết thời hạn. Hỏi BTC để chắc nó còn đến sau chung kết 11/12                           |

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

# 3. Tạo hạ tầng (khoảng 10 phút, phần lâu nhất là RDS).
#    alertEmail là email nhận cảnh báo chi phí, bắt buộc.
pnpm infra:deploy -c alertEmail=<email-cua-ban>
```

Khi xong, CDK in ra `WebUrl`, `AmplifyAppId`, `UploadsBucket`, `DbEndpoint`, `DbSecretArn`.

Bước cuối, để APK biết gọi API ở đâu: trên GitHub vào **Settings → Secrets and variables → Actions → Variables**, tạo biến `MOOMOO_API_URL` với giá trị `WebUrl`. Nếu thiếu biến này, workflow phát hành sẽ dừng ở bước build APK.

Tạo database trên AWS không có dữ liệu demo. Migration tự chạy khi Amplify build; muốn thêm dữ liệu demo thì chạy seed với `DATABASE_URL` thật (xem mục "Lấy DATABASE_URL" bên dưới):

```bash
DATABASE_URL='<url>' pnpm --filter api exec prisma db seed
```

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

Chạy khoảng 11 ngày nên tổng chi phí dự kiến vài USD đến khoảng 10 USD (chủ yếu là database).

## Chi phí và giới hạn tiêu tiền

Mặc định trần là **20 USD/tháng** (sửa `monthlyBudgetUsd` trong `cdk.json`, hoặc `-c monthlyBudgetUsd=10`).

| Mức                             | Chuyện gì xảy ra                                                                                                                              |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Đã tiêu 50% và 80%              | Email cảnh báo                                                                                                                                |
| Dự báo sẽ vượt 100% trong tháng | Email cảnh báo                                                                                                                                |
| Đã tiêu 100%                    | Tự động: chặn mọi lệnh gọi AI (Bedrock) và upload ảnh, **tắt database**. API vẫn trả lời nhưng app không chạy được luồng chính. Có email báo. |

Chi phí cố định duy nhất là database (`db.t4g.micro`, cỡ 15 đến 20 USD nếu chạy cả tháng; nếu tài khoản còn free tier thì gần như 0). S3, Amplify và Bedrock tính theo lượng dùng, với lượng dùng của bản thi là vài USD.

**Giới hạn cần biết:** AWS chỉ cập nhật số liệu chi phí vài lần mỗi ngày (có thể trễ 8 đến 12 giờ), nên trần này không chặn tức thì. Nếu có vòng lặp gọi AI liên tục, tiền có thể vượt trần một chút trước khi bị chặn. Vì vậy code AI cũng nên tự giới hạn số lượt gọi (xem các issue AI).

Khi bị chặn, mở lại bằng cách:

```bash
# Gỡ chính sách chặn AI khỏi role (tên đầy đủ xem trong IAM console, bắt đầu bằng MooMoo-SpendingKillSwitch)
aws iam detach-role-policy --role-name <ComputeRole> --policy-arn <SpendingKillSwitch ARN>
# Bật lại database
aws rds start-db-instance --db-instance-identifier <id>
```

Lưu ý: RDS đang tắt sẽ tự bật lại sau 7 ngày. Sau chung kết (11/12) nhớ chạy `destroy` (mục cuối) để không tốn thêm.

## Lấy DATABASE_URL để chạy Prisma từ máy

```bash
aws secretsmanager get-secret-value --secret-id moomoo/db --query SecretString --output text
# postgresql://moomoo_admin:<password>@<host>:5432/moomoo?sslmode=require
```

Dùng khi cần chạy migration lên DB thật. Không ghi vào `apps/api/.env.local` khi code hằng ngày, vì local dùng Postgres trong Docker.

## Sửa hạ tầng

```bash
pnpm --filter infra diff     # xem sẽ thay đổi gì
pnpm infra:deploy            # áp dụng
```

CI chạy `cdk synth` trên mỗi PR, nên lỗi cú pháp trong `infra/` sẽ bị bắt trước khi merge.

## Đánh đổi cần biết

- **Database mở ra internet.** Server của Amplify không có IP cố định và không vào được VPC, nên RDS phải public. Bù lại: mật khẩu dài tự sinh, chỉ nhận kết nối TLS. Đủ cho bản thi; nếu làm thật thì chuyển sang RDS Proxy/VPC hoặc server chạy trong VPC.
- **`DATABASE_URL` hiện trong Amplify console** (mục Environment variables) cho ai có quyền vào tài khoản AWS.
- **Ảnh tự xóa sau 60 ngày** để bucket không phình ra.
- **Nếu Sandbox chặn một dịch vụ** (ví dụ RDS, Amplify hoặc Budgets): ghi vào issue "Kiểm tra AWS Sandbox và chọn nơi host", phương án dự phòng là Neon/Supabase cho DB và Vercel cho API.
- **Tài khoản Sandbox bị xóa khi hết hạn**, nên mọi thứ cần giữ (code, migration, tài liệu) phải nằm trong repo, không chỉ trên AWS.

## Xóa

```bash
pnpm infra:destroy
```

RDS để lại một snapshot cuối và bucket ảnh được giữ lại (vài cent mỗi tháng), xóa tay trong console nếu không cần.
