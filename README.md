# MooMoo

**Trợ lý AI đặt món theo nhóm và chia bill.** MooMoo là bài dự thi MoMo Techday 2027 (đề "Chia Bill Nhóm").

Cả nhóm mở một plan, thêm menu của quán và nhắn trong chat xem mỗi người muốn gì. AI đọc ảnh menu và chat rồi gom thành một đơn chung. Mua xong, người mua chụp hóa đơn: AI đọc bill, ghép từng dòng với đơn và báo chỗ nào không khớp. Sau đó server chia số tiền thực trả (đã tính giảm giá, voucher và phí), bù trừ công nợ trong nhóm, và mọi người trả nhau qua ví MoMo.

Giao diện app bằng tiếng Việt. Tiền luôn là số nguyên VND (`BIGINT` trong Postgres, `bigint` trong TypeScript, `Long` trong Kotlin). Chỉ server tính ai trả bao nhiêu; app chỉ hiển thị kết quả và gửi lựa chọn của người dùng.

## Tính năng

| Phần                    | Làm gì                                                                                                                                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tài khoản               | Đăng ký và đăng nhập bằng số điện thoại + mật khẩu (JWT). Hồ sơ có tên hiển thị và avatar chữ cái. Mỗi tài khoản có một ví MoMo mô phỏng.                                                                                                        |
| Nhóm                    | Tạo nhóm, thêm thành viên bằng số điện thoại hoặc chọn từ người quen (người đã chung nhóm). Trang nhóm có plan, hoạt động, số tin chưa đọc và công nợ. Rời nhóm.                                                                                 |
| Mời vào nhóm            | Mã mời 8 ký tự (hạn 7 ngày), gửi dạng link mở thẳng vào app qua deep link `moomoo://join/CODE`.                                                                                                                                                  |
| Chat                    | Chat nhóm và chat trong plan, cập nhật gần như tức thì (long polling bằng `LISTEN/NOTIFY` của Postgres). AI chỉ được đọc chat của plan sau khi nhóm cho phép.                                                                                    |
| AI đọc menu             | Tải ảnh menu (hoặc dán chữ), AI trích ra món, size, topping và giá. Món nào cũng sửa, thêm hoặc xóa được sau đó.                                                                                                                                 |
| AI lên đơn từ chat      | AI biến chat của plan thành đơn nháp cho từng người, dùng đúng ID món và tùy chọn trong menu. Yêu cầu mơ hồ thành câu hỏi cho người mua chứ không đoán. Người mua duyệt, sửa, chốt đơn, rồi có màn hình đơn để đọc cho quán.                     |
| AI đọc hóa đơn          | Chụp bill (hoặc nhập tay). AI đọc tên quán, số hóa đơn, các dòng món, giảm giá, phí và tổng tiền. Một hóa đơn chỉ được chốt một lần trong mỗi nhóm.                                                                                              |
| Đối soát bill           | AI đề xuất mỗi dòng bill thuộc dòng nào của đơn; server kiểm tra lại từng cặp và báo chỗ lệch (thiếu món, thừa món, lệch giá) để người mua xem trước khi chốt. Bill đã chốt có thể sửa thành phiên bản mới.                                      |
| Chia giảm giá / voucher | Giảm giá chia theo tỉ lệ số tiền của mỗi người hoặc chia đều, có thể chỉ áp cho một số dòng bill. Phí chia theo tỉ lệ. Làm tròn bằng phương pháp **Largest Remainder** với số nguyên, nên tổng phần của mọi người luôn khớp đúng số tiền đã trả. |
| Chi tiết từng người     | Mỗi người xem phần của mình được tính ra sao (món, giảm giá, phí, tổng) và chia sẻ đoạn giải thích đó qua bảng chia sẻ của Android.                                                                                                              |
| Công nợ                 | Công nợ chỉ lấy từ bill đã chốt, được bù trừ theo từng cặp trên tất cả plan của nhóm, lọc được theo plan hoặc thành viên và dẫn về bill gốc. Trang chủ có tổng "Bạn cần thu / Bạn cần trả" và danh sách việc cần làm.                            |
| Thanh toán MoMo         | Gửi yêu cầu thanh toán, chuyển tiền vào ví MoMo của người nhận (có idempotency key), màn hình chuyển thành công, và người nhận xác nhận "Đã nhận" (có hoàn tác). **Ví và giao dịch là mô phỏng (`provider: MOCK`); không gọi API MoMo thật.**    |
| Chế độ demo             | Khi bật `DEMO_MODE=true` trên một database demo riêng, API tạo sẵn tài khoản mẫu và app hiện màn chọn tài khoản một chạm. Nếu không, app dùng đăng nhập thật bằng số điện thoại + mật khẩu.                                                      |

## Kiến trúc

```
App Android (Kotlin Multiplatform + Compose Multiplatform, mobile/)
        │  HTTPS / JSON, Bearer JWT
        ▼
API (Next.js route handlers, apps/api) ──► Postgres trên Supabase (local: Docker), migration bằng Prisma
        ├──► Lưu ảnh: STORAGE_DRIVER = local | s3 | cloudinary
        └──► AI: AI_PROVIDER = mock | openai | bedrock
```

- **API** (`apps/api`): route handler Next.js 15 trong `app/api`, logic theo tính năng trong `src/features/<tên>` (`users`, `groups`, `menus`, `orders`, `bills`, `debts`, `home`). Input và output của AI đều được kiểm tra bằng Zod.
- **Database**: PostgreSQL qua Prisma (`apps/api/prisma`). Database dùng chung đặt trên Supabase (ap-southeast-1); khi code trên máy thì chạy bằng Docker. Số dư công nợ lấy từ các view SQL trên bill đã chốt và các khoản đã trả.
- **Lưu ảnh**: `local` ghi vào `apps/api/.uploads/`, `s3` dùng `S3_BUCKET`, `cloudinary` lưu file private bằng `CLOUDINARY_URL` trong thư mục `CLOUDINARY_FOLDER` (mặc định `moomoo`). Ảnh chỉ được trả qua route API có kiểm tra quyền.
- **AI**: `mock` trả lời mẫu, không tốn tiền. `openai` dùng OpenAI Responses API với strict function calling (mặc định `gpt-4.1-mini`; demo dùng `gpt-4.1` qua `OPENAI_MODEL`). `bedrock` dùng Amazon Bedrock, mặc định `global.amazon.nova-2-lite-v1:0` (`BEDROCK_MODEL_ID`). AI chỉ đề xuất; server kiểm tra mọi ID và tự tính toàn bộ tiền.
- **Mobile** (`mobile/`): `shared` chứa API client, lưu phiên đăng nhập (Android Keystore), repository và định dạng tiền, có test; `composeApp` chứa màn hình Compose và ViewModel. Phần iOS build được nhưng chưa có project Xcode.
- **Deploy**: API chạy trên Render (region Singapore), cấu hình trong `render.yaml`. Mỗi lần merge vào `main` có sửa API thì Render tự build, chạy migration lên Supabase rồi deploy. Xem [Deploy API lên Render](#deploy-api-lên-render).

## Cấu trúc repo

| Đường dẫn            | Nội dung                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------- |
| `apps/api/`          | API: route trong `app/api`, tính năng trong `src/features`, script và dữ liệu đánh giá AI |
| `apps/api/prisma/`   | Schema database, migration và seed demo ([README](apps/api/prisma/README.md))             |
| `mobile/`            | App Kotlin Multiplatform ([README](mobile/README.md))                                     |
| `render.yaml`        | Cấu hình service API trên Render (Blueprint)                                              |
| `docs/screens/`      | 23 màn hình thiết kế UI                                                                   |
| `docs/evidence/`     | Ảnh chụp từ các lần test end-to-end                                                       |
| `.github/workflows/` | CI cho PR, build mobile, phát hành                                                        |

## Chạy trên máy

Cần: Node 22, Docker, pnpm (`corepack enable`), và để build app thì cần JDK 17 cùng Android SDK.

### API

```bash
pnpm local:setup              # cài thư viện, chép .env.example thành apps/api/.env.local, bật Postgres
pnpm --filter api db:migrate  # chạy migration lên Postgres local
pnpm dev                      # API ở http://localhost:3000
```

Mở http://localhost:3000/api/health để kiểm tra trạng thái database, driver lưu ảnh và nhà cung cấp AI.

Chạy ở cổng khác, ví dụ cổng mà APK đang trỏ tới:

```bash
cd apps/api
npx dotenv -e .env.local -- npx next dev -p 3040
```

| Lệnh                                | Việc                                            |
| ----------------------------------- | ----------------------------------------------- |
| `pnpm local:up` / `pnpm local:down` | Bật / tắt Postgres local (giữ dữ liệu)          |
| `pnpm local:reset`                  | Xóa sạch dữ liệu local và bật lại               |
| `pnpm --filter api db:deploy`       | Chạy migration lên database đã deploy           |
| `pnpm --filter api db:seed:demo`    | Tạo tài khoản demo (chỉ trên database demo)     |
| `pnpm --filter api eval:orders`     | Đo độ chính xác AI lên đơn trên các chat mẫu    |
| `pnpm check`                        | Lint, kiểm tra format, typecheck và test như CI |

### Biến môi trường

Đặt trong `apps/api/.env.local` (đã nằm trong .gitignore) hoặc trong môi trường của tiến trình API. Ý nghĩa từng biến có trong `.env.example`. **Không bao giờ commit giá trị, và không đưa bí mật vào app Android.**

| Nhóm     | Biến                                                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Database | `DATABASE_URL`, `DIRECT_URL`                                                                                                   |
| Xác thực | `JWT_SECRET`                                                                                                                   |
| Lưu ảnh  | `STORAGE_DRIVER`, `S3_BUCKET`, `CLOUDINARY_URL`, `CLOUDINARY_FOLDER`                                                           |
| AI       | `AI_PROVIDER`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `BEDROCK_MODEL_ID`, `APP_REGION`, `AI_ORDER_TIMEOUT_MS`, `AI_ORDER_TEST_MODE` |
| Demo     | `DEMO_MODE`, `DEMO_PASSWORD`, `DEMO_DATABASE_NAME`, `DEMO_RESET_ENABLED`, `DEMO_RESET_TOKEN`                                   |
| Link     | `PUBLIC_APP_URL` (địa chỉ gốc cho link mời)                                                                                    |

Bedrock dùng cách đăng nhập AWS thông thường (ví dụ `aws configure`, SSO, hoặc API key của Bedrock trong `AWS_BEARER_TOKEN_BEDROCK`). API key của Bedrock có hạn dùng, nên cần làm mới trước buổi demo.

### APK Android

```bash
cd mobile
./gradlew :shared:testDebugUnitTest
MOOMOO_API_URL=http://10.0.2.2:3040 ./gradlew :composeApp:assembleDebug --no-daemon
```

APK nằm ở `mobile/composeApp/build/outputs/apk/debug/`. `MOOMOO_API_URL` được gắn vào lúc build:

- Emulator: `http://10.0.2.2:<cổng>` là laptop khi nhìn từ emulator.
- Điện thoại thật cùng Wi-Fi: `http://<IP LAN của laptop>:<cổng>`. IP LAN đổi khi sang mạng khác, nên phải build lại APK.
- Bản release chặn `http` thường, nên APK cho điện thoại trỏ về laptop phải là bản debug (hoặc dùng URL `https`).
- API trên Render: dùng địa chỉ `https` của service, chạy được trên mọi mạng và build được bản release:

```bash
MOOMOO_API_URL=https://moomoo-api.onrender.com ./gradlew :composeApp:assembleRelease --no-daemon
```

APK release nằm ở `mobile/composeApp/build/outputs/apk/release/` và được ký bằng debug key để cài trực tiếp.

Ở chế độ demo, có thể gắn sẵn mật khẩu demo bằng `MOOMOO_DEMO_PASSWORD` hoặc `moomoo.demoPassword` trong `mobile/local.properties` (không commit). Gradle cần JDK 17 và `sdk.dir` trong `mobile/local.properties`.

## Deploy API lên Render

API (`apps/api`) đang chạy trên [Render](https://render.com) tại **https://moomoo-api.onrender.com** (kiểm tra: [`/api/health`](https://moomoo-api.onrender.com/api/health)). Service này được tạo tay trên dashboard Render; [`render.yaml`](render.yaml) ghi lại đúng các thiết lập của nó, và dùng được để tạo lại service bằng Blueprint khi cần. Sửa thiết lập trên dashboard thì sửa cả file này.

| Mục          | Giá trị                                                                                                               |
| ------------ | --------------------------------------------------------------------------------------------------------------------- |
| Region       | Singapore (gần Việt Nam và gần database Supabase ap-southeast-1)                                                      |
| Node         | 22 (`NODE_VERSION`)                                                                                                   |
| Build        | `corepack enable && pnpm install --frozen-lockfile && pnpm --filter api run db:deploy && pnpm --filter api run build` |
| Start        | `pnpm --filter api exec next start -H 0.0.0.0 -p $PORT`                                                               |
| Health check | `/api/health`                                                                                                         |
| Tự deploy    | Mỗi commit lên `main` có sửa `apps/api/`, `package.json`, `pnpm-lock.yaml` hoặc `render.yaml`                         |

Migration chạy trong bước build (`db:deploy` dùng `DIRECT_URL`). Nếu migration lỗi thì build dừng và bản cũ vẫn chạy. Ổ đĩa của Render bị xóa mỗi lần deploy hoặc khởi động lại, nên ảnh menu và bill lưu trên Cloudinary (`STORAGE_DRIVER=cloudinary`).

### Tạo lại service (chỉ khi cần)

1. Đăng nhập Render bằng GitHub, cho Render quyền đọc repo `ndphon1003/MooMoo`.
2. **New → Blueprint**, chọn repo, nhánh `main`. Render đọc `render.yaml` và tạo service `moomoo-api`.
3. Render hỏi các biến `sync: false`. Dán giá trị vào đó (không ghi vào repo hay chat):

| Biến             | Lấy ở đâu                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`   | Supabase → Connect → ORMs → Prisma: transaction pooler, cổng 6543, `?pgbouncer=true&connection_limit=1` |
| `DIRECT_URL`     | Supabase → Connect → ORMs → Prisma: session pooler, cổng 5432                                           |
| `CLOUDINARY_URL` | Cloudinary → Settings → API Keys (`cloudinary://<api_key>:<api_secret>@<cloud_name>`)                   |
| `OPENAI_API_KEY` | Khóa OpenAI của đội                                                                                     |

Các biến còn lại đã có sẵn trong `render.yaml`: `NODE_VERSION`, `STORAGE_DRIVER=cloudinary`, `AI_PROVIDER=openai`, `OPENAI_MODEL=gpt-4.1`, `DEMO_MODE=false`, `DEMO_RESET_ENABLED=false`. `JWT_SECRET` do Render tự sinh. Link mời dùng địa chỉ `https://….onrender.com` của service (`RENDER_EXTERNAL_URL`), trừ khi đặt `PUBLIC_APP_URL`.

4. Bấm **Apply**, chờ build xong rồi mở `https://<tên-service>.onrender.com/api/health`. Kết quả đúng: `"ok": true`, `"database": true`, `"storage": "cloudinary"`, `"ai": "openai"`.
5. Build APK release trỏ về địa chỉ đó (xem [APK Android](#apk-android)).

Muốn dùng Bedrock thay OpenAI: đặt `AI_PROVIDER=bedrock`, `APP_REGION=ap-southeast-1` và `AWS_BEARER_TOKEN_BEDROCK` trong tab Environment.

### Lưu ý cho ngày demo

- Gói **Free** ngủ sau 15 phút không có request và mất khoảng 1 phút để thức dậy, lâu hơn thời gian chờ 15 giây của app. Trước buổi demo hãy chuyển service sang gói **Starter** (Settings → Instance Type), hoặc ít nhất mở `/api/health` vài phút trước khi bắt đầu.
- Sau **03/12 23:59:59** (giờ Việt Nam) không được sửa app đang chạy, đúng luật cuộc thi: vào Settings → Build & Deploy, đặt **Auto-Deploy** thành **Off**.
- Log của server xem ở tab **Logs** của service.

## CI và phát hành

Workflow trong `.github/workflows/` chạy lint, format, typecheck, test, build API và kiểm tra migration khớp schema; PR sửa `mobile/` còn chạy test Kotlin, Android lint và build APK debug. Khi phát hành một GitHub Release (ví dụ `v1.0.0`), workflow build APK release trỏ tới biến repo `MOOMOO_API_URL` (địa chỉ API trên Render) và đính kèm vào trang Release. API không deploy qua GitHub Actions mà do Render tự deploy từ `main`.

## Thành viên

| Thành viên | Phụ trách                                                          |
| ---------- | ------------------------------------------------------------------ |
| Vũ         | Nhóm, chat và plan, chia bill và voucher, công nợ, thanh toán MoMo |
| Phôn       | Người dùng, menu, AI lên đơn, AI hóa đơn, trang tổng quan          |
| Thảo       | Kiểm thử (end-to-end trên điện thoại thật) và video demo           |

Quy ước nhánh, PR và chi phí ở [CONTRIBUTING.md](CONTRIBUTING.md).

## Giấy phép

BSD 3-Clause, xem [LICENSE](LICENSE).
