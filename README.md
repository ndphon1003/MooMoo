# MooMoo

**Trợ lý AI đặt món theo nhóm và chia bill.** MooMoo là bài dự thi MoMo TechDay 2026 (đề "Chia Bill Nhóm").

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

## Cài app Android

**Tải APK:** [MooMoo-v1.0.0.apk trên Google Drive](https://drive.google.com/file/d/1NXWU8ZncgqmIS9CtlyzO-mKpezrE4KCn/view?usp=drive_link) (khoảng 10 MB, mở được không cần đăng nhập). Cùng file đó cũng nằm ở GitHub Release [v1.0.0](https://github.com/ndphon1003/MooMoo/releases/tag/v1.0.0), SHA-256 `dc15e056c2470e64e3b9cd163923a8f2a5108aac9791f16030a9f014eef7be5d`.

APK này trỏ tới API đã deploy ở `https://moomoo-api.onrender.com`, nên chỉ cần cài là dùng được, không phải chạy server. Đăng nhập bằng số điện thoại + mật khẩu; chưa có tài khoản thì bấm "Chưa có tài khoản? Đăng ký".

**Quyền truy cập:** repo `ndphon1003/MooMoo` đang để private. Trang Release và source code chỉ mở được bằng tài khoản GitHub đã được thêm vào repo (nếu không sẽ thấy trang 404). Ban tổ chức và giám khảo cần được nhóm mời làm collaborator (quyền Read) để xem code; APK thì tải từ link Google Drive ở trên.

Tài khoản mới đăng ký có ví MoMo mô phỏng 0 ₫, nên trên bản này chưa thử được bước chuyển tiền; luồng thanh toán đầy đủ thử bằng [database demo](#database-demo-và-tài-khoản-có-sẵn-số-dư).

Server dùng gói miễn phí của Render, ngủ sau 15 phút không ai dùng. Nếu lần mở đầu báo lỗi kết nối, mở https://moomoo-api.onrender.com/api/health trên trình duyệt, chờ khoảng 1 phút đến khi thấy `"ok":true` rồi thử lại trong app.

### Cài trên emulator Android

1. Mở Android Studio → **Device Manager** → tạo một thiết bị ảo (ví dụ Pixel, Android 14 hoặc 15) rồi bấm ▶ để bật.
2. Tải `MooMoo-v1.0.0.apk` từ link Google Drive ở trên (hoặc trang Release) về máy tính.
3. Cài bằng một trong hai cách:
   - Kéo thả file `.apk` vào cửa sổ emulator.
   - Hoặc dùng `adb` (có sẵn trong Android SDK, thư mục `platform-tools`):

     ```bash
     adb devices                                   # tìm tên emulator, ví dụ emulator-5554
     adb -s emulator-5554 install -r MooMoo-v1.0.0.apk
     ```

4. Mở app **MooMoo** trong danh sách ứng dụng của emulator, rồi làm tiếp như mục [Sau khi cài](#sau-khi-cài-emulator-và-điện-thoại-như-nhau).

Nếu `adb install` báo `INSTALL_FAILED_UPDATE_INCOMPATIBLE`, emulator đang có một bản MooMoo ký bằng key khác. Gỡ bản cũ rồi cài lại: `adb -s emulator-5554 uninstall app.moomoo` (lệnh này xóa phiên đăng nhập đang lưu trong app).

### Cài trên điện thoại Android thật

#### Cách 1: tải thẳng trên điện thoại

1. Mở [link Google Drive](https://drive.google.com/file/d/1NXWU8ZncgqmIS9CtlyzO-mKpezrE4KCn/view?usp=drive_link) bằng Chrome trên điện thoại, bấm nút tải xuống (⤓). Thành viên có quyền vào repo cũng có thể tải ở trang Release, mục **Assets**.
2. Mở file vừa tải: bấm vào thông báo tải xuống, hoặc mở app **Files** → **Tệp đã tải xuống** rồi chạm `MooMoo-v1.0.0.apk`.
3. Lần đầu, Android chặn với thông báo "Để bảo mật, điện thoại của bạn hiện không được phép cài đặt các ứng dụng không xác định từ nguồn này". Bấm **Cài đặt** trên hộp thoại đó.
4. Bật **Cho phép từ nguồn này**, rồi bấm mũi tên quay lại.
5. Hộp thoại "Bạn có muốn cài đặt ứng dụng này không?" hiện ra, bấm **Cài đặt**. Nếu không thấy, chạm lại file APK một lần nữa.
6. Khi thấy "Ứng dụng đã được cài đặt", bấm **Mở**, rồi làm tiếp như mục [Sau khi cài](#sau-khi-cài-emulator-và-điện-thoại-như-nhau).
7. Nếu Play Protect cảnh báo ứng dụng lạ, chọn **Chi tiết khác → Vẫn cài đặt**. APK được ký bằng debug key nên Play Protect không nhận ra nhà phát triển.

| Bước 2: chạm file APK                                        | Bước 3: Android chặn nguồn lạ                                 | Bước 4: Cho phép từ nguồn này                                  |
| ------------------------------------------------------------ | ------------------------------------------------------------- | -------------------------------------------------------------- |
| <img src="docs/readme/cai-1-mo-file-apk.jpg" width="220" />  | <img src="docs/readme/cai-2-chan-nguon-la.jpg" width="220" /> | <img src="docs/readme/cai-3-cho-phep-nguon.jpg" width="220" /> |
| **Bước 5: bấm Cài đặt**                                      | **Bước 6: đã cài, bấm Mở**                                    | **Màn hình đầu tiên của app**                                  |
| <img src="docs/readme/cai-4-xac-nhan-cai.jpg" width="220" /> | <img src="docs/readme/cai-5-da-cai.jpg" width="220" />        | <img src="docs/readme/02-dang-nhap.jpg" width="220" />         |

Ảnh chụp trên Android 15 tiếng Việt (emulator, file mở từ Tệp đã tải xuống). Trên điện thoại thật, nguồn ở bước 3–4 là **Chrome** hoặc **Files** thay vì "Trình quản lý Tải xuống", và tên mục có thể khác một chút theo hãng.

#### Cách 2: cài qua cáp USB từ máy tính

Cách này chỉ dành cho điện thoại thật. Với emulator thì dùng lệnh `adb` ở mục [Cài trên emulator Android](#cài-trên-emulator-android), không cần bật gỡ lỗi USB.

1. Trên điện thoại: **Cài đặt → Thông tin điện thoại**, chạm **Số hiệu bản tạo** 7 lần để bật **Tùy chọn nhà phát triển**, rồi bật **Gỡ lỗi USB** trong đó.
2. Cắm cáp, chọn **Cho phép** trên hộp thoại gỡ lỗi USB của điện thoại.
3. Trên máy tính:

   ```bash
   adb devices                                   # điện thoại hiện dạng <serial>  device
   adb -s <serial> install -r MooMoo-v1.0.0.apk
   ```

Tên các mục cài đặt có thể khác một chút giữa các hãng (Samsung, Xiaomi, Oppo…). Nếu máy đã có bản MooMoo ký bằng key khác, gỡ bản cũ trước.

### Sau khi cài (emulator và điện thoại như nhau)

Phần này dùng chung cho cả emulator lẫn điện thoại thật: app giống hệt nhau. Lần đầu mở app, bấm "Chưa có tài khoản? Đăng ký" để tạo tài khoản (mật khẩu từ 12 đến 128 ký tự), các lần sau đăng nhập bằng số điện thoại + mật khẩu. Vào được trang chủ là app đã nói chuyện được với server.

| 1. Đăng nhập                                           | 2. Đăng ký                                           | 3. Trang chủ                                           |
| ------------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------------------ |
| <img src="docs/readme/02-dang-nhap.jpg" width="220" /> | <img src="docs/readme/01-dang-ky.jpg" width="220" /> | <img src="docs/readme/03-trang-chu.jpg" width="220" /> |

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
- **Hạ tầng** (`infra/`): AWS CDK, chỉ dùng khi phát hành. Code trên `main` không tự deploy.

## Cấu trúc repo

| Đường dẫn            | Nội dung                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------- |
| `apps/api/`          | API: route trong `app/api`, tính năng trong `src/features`, script và dữ liệu đánh giá AI |
| `apps/api/prisma/`   | Schema database, migration và seed demo ([README](apps/api/prisma/README.md))             |
| `mobile/`            | App Kotlin Multiplatform ([README](mobile/README.md))                                     |
| `infra/`             | AWS CDK để phát hành ([README](infra/README.md))                                          |
| `docs/screens/`      | 23 màn hình thiết kế UI                                                                   |
| `docs/evidence/`     | Ảnh chụp từ các lần test end-to-end                                                       |
| `.github/workflows/` | CI cho PR, build mobile, phát hành                                                        |

## Chạy trên máy

Cần: Node 22, Docker, pnpm (`corepack enable`), và để build app thì cần JDK 17 cùng Android SDK.

### API

Mọi hướng dẫn bên dưới dùng **cổng 3000** cho API.

```bash
git clone https://github.com/ndphon1003/MooMoo.git && cd MooMoo
pnpm local:setup              # cài thư viện, chép .env.example thành apps/api/.env.local, bật Postgres
# Bắt buộc: tạo JWT_SECRET ngẫu nhiên trong apps/api/.env.local (thiếu thì không đăng ký/đăng nhập được)
node -e "const fs=require('fs'),f='apps/api/.env.local';fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace(/^JWT_SECRET=.*$/m,'JWT_SECRET='+require('crypto').randomBytes(32).toString('hex')))"
pnpm --filter api db:migrate  # chạy migration lên Postgres local
pnpm dev                      # API ở http://localhost:3000
```

`JWT_SECRET` phải dài ít nhất 32 byte. Nếu để trống, API vẫn chạy và `/api/health` vẫn báo `ok`, nhưng đăng ký và đăng nhập trả lỗi `503 auth_unavailable`. Lệnh `node -e` ở trên chạy được cả trong bash lẫn PowerShell; cũng có thể tự mở `apps/api/.env.local` và dán một chuỗi ngẫu nhiên 64 ký tự hex vào dòng `JWT_SECRET=`.

Mở http://localhost:3000/api/health để kiểm tra trạng thái database, driver lưu ảnh và nhà cung cấp AI. Với `.env.example` mặc định, ảnh lưu trên máy (`local`) và AI trả lời mẫu (`mock`), không cần key nào. Muốn chạy với ảnh và AI thật, xem [Chạy với ảnh thật trên Cloudinary](#chạy-với-ảnh-thật-trên-cloudinary-không-dùng-mock).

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

### Chạy với ảnh thật trên Cloudinary (không dùng mock)

Mặc định `.env.example` dùng `STORAGE_DRIVER=local` (ảnh nằm trong `apps/api/.uploads/`) và `AI_PROVIDER=mock` (AI trả lời mẫu). Để chạy giống bản đã deploy, ảnh menu và hóa đơn được lưu thật trên Cloudinary và AI đọc ảnh thật:

1. Tạo tài khoản ở [cloudinary.com](https://cloudinary.com) (gói Free là đủ). Trong Console, vào **Settings → API Keys** và chép dòng **API environment variable**, có dạng `cloudinary://<api_key>:<api_secret>@<cloud_name>`.
2. Sửa `apps/api/.env.local` (file này nằm trong .gitignore, không commit):

   ```bash
   STORAGE_DRIVER=cloudinary
   CLOUDINARY_URL=cloudinary://<api_key>:<api_secret>@<cloud_name>
   CLOUDINARY_FOLDER=moomoo-dev        # thư mục trên Cloudinary, để trống thì là "moomoo"
   AI_PROVIDER=openai                  # hoặc bedrock; giữ mock nếu chỉ muốn thử lưu ảnh
   OPENAI_API_KEY=<key của bạn>
   OPENAI_MODEL=gpt-4.1
   DEMO_MODE=false
   ```

   `JWT_SECRET` giữ nguyên giá trị đã tạo ở mục [API](#api).

3. Bật database và chạy API:

   ```bash
   pnpm local:up                 # Postgres local (đã tạo bằng pnpm local:setup)
   pnpm --filter api db:migrate
   pnpm dev                      # API ở http://localhost:3000
   ```

4. Mở http://localhost:3000/api/health, phải thấy `"storage":"cloudinary"` và `"ai":"openai"`.
5. Build APK trỏ về API này (xem mục [APK Android](#apk-android) bên dưới) rồi cài như mục [Cài app Android](#cài-app-android):
   - Emulator: `MOOMOO_API_URL=http://10.0.2.2:3000`.
   - Điện thoại thật cùng Wi-Fi: `MOOMOO_API_URL=http://<IP LAN của laptop>:3000`. Xem IP bằng `ipconfig` (Windows) hoặc `ipconfig getifaddr en0` (macOS). Trên Windows, lần đầu chạy Node sẽ hỏi Firewall: cho phép mạng **Private**, nếu không điện thoại không gọi được API.
6. Trong app, đăng ký tài khoản, tạo nhóm và plan, rồi tải ảnh menu hoặc chụp hóa đơn. Ảnh được lưu dạng private trong thư mục `CLOUDINARY_FOLDER` (Media Library, loại **raw**). App chỉ xem được ảnh qua API có kiểm tra quyền, không có link công khai.

| Tải ảnh menu trong plan ("Thêm menu → Chụp hoặc chọn ảnh menu") | AI đọc ảnh thành danh sách món                           | Hóa đơn sau khi AI đọc, chờ chốt                     |
| --------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------- |
| <img src="docs/readme/04-them-anh-menu.jpg" width="220" />      | <img src="docs/readme/05-menu-ai-doc.jpg" width="220" /> | <img src="docs/readme/06-hoa-don.jpg" width="220" /> |

Muốn dùng database Supabase dùng chung thay cho Postgres local thì đặt `DATABASE_URL` và `DIRECT_URL` theo hướng dẫn trong `.env.example`. Đây là dữ liệu thật của cả nhóm, nên chạy migration bằng `npx dotenv -e .env.local -- pnpm run db:deploy` (trong `apps/api`), không dùng `db:migrate`.

### Database demo và tài khoản có sẵn số dư

Tài khoản mới đăng ký có ví MoMo mô phỏng với số dư 0 ₫, và chưa có chức năng nạp tiền, nên không chuyển tiền được. Để thử trọn luồng thanh toán, tạo một database demo riêng rồi seed sẵn 4 tài khoản (Phôn, Vũ, Thảo, Giám khảo), mỗi ví **500.000 ₫**, kèm nhóm "Demo Sasin" có sẵn menu và plan.

Lệnh seed chỉ chạy trên database có tên dạng `moomoo_demo` hoặc `moomoo_demo_<hậu tố>`, và kiểm tra lại tên này trước khi ghi, nên không thể seed nhầm vào database `moomoo` hay Supabase.

1. Tạo database `moomoo_demo` trong Postgres local (đã bật bằng `pnpm local:setup`):

   ```bash
   docker compose exec db createdb -U moomoo moomoo_demo
   ```

2. Sửa `apps/api/.env.local`:

   ```bash
   DATABASE_URL=postgresql://moomoo:moomoo@localhost:5432/moomoo_demo
   DIRECT_URL=postgresql://moomoo:moomoo@localhost:5432/moomoo_demo
   DEMO_MODE=true
   DEMO_DATABASE_NAME=moomoo_demo
   DEMO_PASSWORD=<mật khẩu chung cho 4 tài khoản demo, 12–128 ký tự>
   ```

3. Dừng `pnpm dev` nếu đang chạy (Ctrl+C), vì API đang mở giữ kết nối tới database cũ. Rồi chạy migration, seed và API:

   ```bash
   pnpm --filter api db:migrate
   pnpm --filter api db:seed:demo   # chạy lại nhiều lần vẫn an toàn
   pnpm dev
   ```

4. Build APK demo trỏ về API này, gắn sẵn mật khẩu demo để đăng nhập một chạm (xem [APK Android](#apk-android)):

   ```bash
   cd mobile
   MOOMOO_API_URL=http://10.0.2.2:3000 MOOMOO_DEMO_PASSWORD=<DEMO_PASSWORD ở trên> ./gradlew :composeApp:assembleDebug --no-daemon
   ```

   Mở app sẽ thấy màn chọn 4 tài khoản demo thay cho màn đăng nhập. Muốn quay về database thường thì trả `DATABASE_URL`, `DIRECT_URL` về `.../moomoo` và đặt `DEMO_MODE=false`.

### APK Android

```bash
cd mobile
./gradlew :shared:testDebugUnitTest
MOOMOO_API_URL=http://10.0.2.2:3000 ./gradlew :composeApp:assembleDebug --no-daemon
adb -s emulator-5554 install -r composeApp/build/outputs/apk/debug/composeApp-debug.apk
```

Trên Windows PowerShell thì đặt biến trước: `$env:MOOMOO_API_URL="http://10.0.2.2:3000"; .\gradlew.bat :composeApp:assembleDebug --no-daemon`.

APK nằm ở `mobile/composeApp/build/outputs/apk/debug/`. `MOOMOO_API_URL` được gắn vào lúc build:

- Emulator: `http://10.0.2.2:<cổng>` là laptop khi nhìn từ emulator.
- Điện thoại thật cùng Wi-Fi: `http://<IP LAN của laptop>:<cổng>`. IP LAN đổi khi sang mạng khác, nên phải build lại APK.
- Bản release chặn `http` thường, nên APK cho điện thoại trỏ về laptop phải là bản debug (hoặc dùng URL `https`).

Ở chế độ demo, có thể gắn sẵn mật khẩu demo bằng `MOOMOO_DEMO_PASSWORD` hoặc `moomoo.demoPassword` trong `mobile/local.properties` (không commit). Gradle cần JDK 17 và `sdk.dir` trong `mobile/local.properties`.

## CI và phát hành

Mỗi PR chạy lint, format, typecheck, test, build API, kiểm tra migration khớp schema và `cdk synth`; PR sửa `mobile/` còn chạy test Kotlin, Android lint và build APK debug. Chỉ khi phát hành một GitHub Release (ví dụ `v1.0.0`) thì API mới được deploy lên AWS và APK release được đính kèm. Xem [infra/README.md](infra/README.md).

## Tài sản và dữ liệu có sẵn

Nhóm không dùng ảnh stock, bộ icon, font hay tài nguyên thiết kế trả phí nào.

| Tài sản                                                                                                   | Nguồn                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Ảnh menu và hóa đơn Highlands Coffee (`docs/evidence/`, dữ liệu test trong `orders/highlands-fixture.ts`) | Thành viên nhóm tự chụp tại quán, chỉ dùng để kiểm thử AI đọc ảnh. Tên và nhãn hiệu Highlands Coffee thuộc chủ sở hữu, nhóm không có liên kết với thương hiệu này. |
| Menu mẫu "Mì cay Sasin" trong seed demo (`users/demo-fixture.ts`)                                         | Nhóm tự gõ để làm dữ liệu demo. Tên món và giá chỉ để minh họa, không lấy từ menu chính thức của quán.                                                             |
| Chat mẫu đánh giá AI (`apps/api/fixtures/ai/orders.json`)                                                 | Do AI (Claude) viết theo kiểu chat nhóm, không thu thập từ người thật. Giá chỉ để minh họa.                                                                        |
| 23 màn thiết kế (`docs/screens/`)                                                                         | Nhóm tự thiết kế (POC v4, 24/11/2026) trong tài liệu đặc tả.                                                                                                       |
| Ảnh chụp màn hình (`docs/evidence/`, `docs/readme/`, `mobile/screenshots/`)                               | Chụp từ app MooMoo trên emulator trong các lần kiểm thử.                                                                                                           |
| Icon, font, logo                                                                                          | Icon trong app vẽ bằng Compose, font là font hệ thống Android (Roboto), icon launcher là icon mặc định của Android.                                                |
| Ví và giao dịch MoMo                                                                                      | Mô phỏng hoàn toàn (`provider: MOCK`), không gọi API hay dùng tài sản thương hiệu của MoMo.                                                                        |

## Thư viện mã nguồn mở

Tất cả là thư viện mã nguồn mở, dùng đúng giấy phép gốc; danh sách đầy đủ có phiên bản nằm trong `package.json`, `apps/api/package.json`, `pnpm-lock.yaml` và `mobile/gradle/libs.versions.toml`.

| Phần           | Thư viện                                                                                                                                                                                                                                                                                                                                                                                                           | Giấy phép          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ |
| API            | [Next.js](https://github.com/vercel/next.js), [React](https://github.com/facebook/react), [Zod](https://github.com/colinhacks/zod), [node-postgres (`pg`)](https://github.com/brianc/node-postgres)                                                                                                                                                                                                                | MIT                |
| API            | [Prisma](https://github.com/prisma/prisma) (`prisma`, `@prisma/client`), [AWS SDK for JavaScript v3](https://github.com/aws/aws-sdk-js-v3) (Bedrock Runtime, S3)                                                                                                                                                                                                                                                   | Apache-2.0         |
| Công cụ dev    | [TypeScript](https://github.com/microsoft/TypeScript)                                                                                                                                                                                                                                                                                                                                                              | Apache-2.0         |
| Công cụ dev    | [Vitest](https://github.com/vitest-dev/vitest), [ESLint](https://github.com/eslint/eslint), [typescript-eslint](https://github.com/typescript-eslint/typescript-eslint), [Prettier](https://github.com/prettier/prettier), [tsx](https://github.com/privatenumber/tsx), [dotenv-cli](https://github.com/entropitor/dotenv-cli)                                                                                     | MIT                |
| Mobile         | [Kotlin](https://github.com/JetBrains/kotlin), [Compose Multiplatform](https://github.com/JetBrains/compose-multiplatform) (Material 3, Navigation, Lifecycle), [kotlinx.coroutines / serialization / datetime](https://github.com/Kotlin), [Ktor client](https://github.com/ktor/ktor), [AndroidX Activity](https://developer.android.com/jetpack/androidx), [Turbine](https://github.com/cashapp/turbine) (test) | Apache-2.0         |
| Database local | [PostgreSQL 16](https://www.postgresql.org/) (image Docker `postgres:16-alpine`)                                                                                                                                                                                                                                                                                                                                   | PostgreSQL License |

Dịch vụ bên thứ ba (không phải thư viện, dùng theo điều khoản của từng nhà cung cấp): Supabase (Postgres), Render (chạy API), Cloudinary (lưu ảnh), OpenAI API và Amazon Bedrock (AI).

## Công cụ AI

**AI tích hợp trong sản phẩm** (người dùng gặp khi dùng app):

- **OpenAI** (Responses API, model `gpt-4.1` trên bản đã deploy, `gpt-4.1-mini` mặc định khi chạy local) và **Amazon Bedrock** (`amazon.nova-2-lite`, tùy chọn): đọc ảnh menu, lên đơn từ chat của plan, đọc ảnh hóa đơn và đề xuất ghép dòng bill với đơn.
- AI chỉ đề xuất. Server kiểm tra mọi kết quả bằng Zod và tự tính toàn bộ số tiền (chia bill, giảm giá, công nợ); AI không quyết định ai trả bao nhiêu. AI chỉ được đọc chat của plan sau khi nhóm cho phép.

**AI hỗ trợ quá trình phát triển** (không chạy trong sản phẩm):

- **Claude Code** (Anthropic) và **OpenAI Codex**: hỗ trợ viết code, test, tài liệu và review trong quá trình làm. Các commit có AI tham gia ghi `Co-Authored-By: Claude`; nhánh do Codex tạo có tiền tố `codex/`.
- Chat mẫu dùng để đo độ chính xác AI (`apps/api/fixtures/ai/orders.json`) do Claude viết.

## Thành viên

| Thành viên | Phụ trách                                                          |
| ---------- | ------------------------------------------------------------------ |
| Vũ         | Nhóm, chat và plan, chia bill và voucher, công nợ, thanh toán MoMo |
| Phôn       | Người dùng, menu, AI lên đơn, AI hóa đơn, trang tổng quan          |
| Thảo       | Kiểm thử (end-to-end trên điện thoại thật) và video demo           |

Quy ước nhánh, PR và chi phí ở [CONTRIBUTING.md](CONTRIBUTING.md).

## Giấy phép

BSD 3-Clause, xem [LICENSE](LICENSE).
