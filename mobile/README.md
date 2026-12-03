# MooMoo mobile (Kotlin Multiplatform)

Một codebase Kotlin cho Android và iOS, giao diện bằng Compose Multiplatform. App gọi API trong `apps/api`; mọi phép tính tiền do server quyết định.

## Cấu trúc

Hai module Gradle; bên trong chia theo tính năng (package), không tách thêm module để build nhanh và cấu hình gọn.

```
shared/src/commonMain/kotlin/app/moomoo/shared/
  core/network/      ApiClient (Ktor, một instance cho cả app): gắn token đăng nhập, lỗi API thành ApiException
  core/session/      SessionStore: tài khoản đang đăng nhập (token), lưu qua SessionStorage (Android Keystore, iOS Keychain); gặp 401 thì tự đăng xuất
  core/money/        Vnd, formatVnd()
  feature/<tên>/     model (@Serializable) + repository trả về Flow, ví dụ feature/status
composeApp/src/commonMain/kotlin/app/moomoo/app/
  App.kt             điểm vào chung: theme + navigation
  AppContainer.kt    tạo ApiClient, SessionStore và các repository một lần
  navigation/        Route (type-safe), AppNavHost (đồ thị màn), PocScreen (23 màn POC ở đâu, task nào)
  ui/theme/          MooMooTheme (màu MoMo lấy từ docs/screens, chữ, bo góc)
  ui/components/     MooTopBar, MooCard, SectionHeader, LetterAvatar, placeholder cho màn chưa làm
  feature/<tên>/     <Tên>Screen.kt + <Tên>ViewModel.kt
```

### Màn hình và navigation

Mỗi màn đầy đủ là một `Route` trong `navigation/Routes.kt` và một `composable<Route.X>` trong `AppNavHost`. Màn chỉ nhận callback (`onBack`, `onOpenX`), không nhận `NavController`. Bottom sheet không phải route: màn tự mở.

Màn nào chưa làm thì hiện placeholder (`PlaceholderBody`): số màn trong `docs/screens`, thư mục feature, các task, nút sang màn tiếp theo để bấm thử cả luồng. Khi nhận task, thay placeholder bằng UI thật và giữ nguyên các callback. Danh sách 23 màn xem trong app ở "Công cụ cho dev".

Luồng hiện có: Đăng nhập demo (US-01) → 01 Trang chủ → 02 Trang nhóm → 03 Chat nhóm / 04 Thông tin nhóm / 20 Công nợ / Plan (tab Chat 05–12, tab Hóa đơn 13–18) → sheet 21 Chuyển tiền → 22 Chuyển tiền thành công.

| Module       | Nội dung                                                                                                               |
| ------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `shared`     | Logic dùng chung, không có UI. Phần riêng từng nền tảng chỉ nằm trong `androidMain` / `iosMain` (`expect`/`actual`)    |
| `composeApp` | Màn hình Compose dùng chung (`commonMain`), ViewModel, điểm vào Android (`MainActivity`) và iOS (`MainViewController`) |

Tên tính năng giống bên API (`apps/api/src/features`): `users`, `groups`, `plans`, `menus`, `orders`, `bills`, `splits`, `debts`, `payments`, `dashboard` (một thư mục cho mỗi epic).

### Thêm một tính năng (ví dụ `orders`)

1. `shared/.../feature/orders/`: model khớp JSON của API và `OrderRepository(api: ApiClient)` gọi `api.get<...>("api/...")` / `api.post(...)`, trả về `Flow`.
2. Test trong `shared/src/commonTest/.../feature/orders/` với Ktor `MockEngine` (xem `feature/status`).
3. Thêm repository vào `AppContainer`.
4. `composeApp/.../feature/orders/`: `OrdersViewModel` + `OrdersScreen`, rồi gắn màn hình trong `App.kt`.
5. Một feature không import package bên trong feature khác; dùng chung thì đưa vào `core/`.

Phiên bản thư viện nằm hết trong `gradle/libs.versions.toml`.

## Chạy trên Android

Cần Android Studio (bản mới, có Kotlin Multiplatform plugin) và JDK 17.

1. Ở thư mục gốc repo: `pnpm local:setup && pnpm dev` để bật API ở `http://localhost:3000`.
2. Mở thư mục `mobile/` bằng Android Studio, chọn cấu hình `composeApp`, chạy trên emulator.
   Bản debug gọi `http://10.0.2.2:3000`, tức là máy tính của bạn khi nhìn từ emulator.
3. Màn đầu là chọn tài khoản demo, lấy từ `GET /api/auth/demo-accounts` rồi đăng nhập bằng `POST /api/auth/login`. API phải chạy ở chế độ demo với database demo riêng và đã seed (`DEMO_MODE=true`, `pnpm db:seed:demo`, xem `apps/api/src/features/users/README.md`). Bấm "Công cụ cho dev" để xem trạng thái máy chủ (database, AI); thấy "Máy chủ đang chạy" là đã nối được.
4. Mật khẩu demo (`DEMO_PASSWORD` của API): ghi `moomoo.demoPassword=...` vào `mobile/local.properties` (không commit) hoặc đặt biến `MOOMOO_DEMO_PASSWORD` trước khi build, để chạm một lần là vào. Không có thì màn đăng nhập hiện ô nhập mật khẩu.

Muốn trỏ app tới API khác (ví dụ điện thoại thật cùng Wi-Fi, hoặc API trên AWS), đặt biến môi trường trước khi build: `MOOMOO_API_URL=http://192.168.1.10:3000 ./gradlew :composeApp:assembleDebug`.

Dòng lệnh:

```bash
cd mobile
./gradlew :shared:testDebugUnitTest      # test logic dùng chung
./gradlew :composeApp:assembleDebug      # APK ở composeApp/build/outputs/apk/debug/
```

## iOS

Cần máy Mac có Xcode. Phần Kotlin đã sẵn (`iosArm64`, `iosSimulatorArm64`, framework `ComposeApp`). Còn thiếu project Xcode `iosApp`: tạo bằng KMP wizard của JetBrains (kmp.jetbrains.com) rồi gọi `MainViewControllerKt.MainViewController(apiBaseUrl:)`. CI không build iOS vì máy macOS trên GitHub tốn phút gấp 10 lần.

## CI và phát hành

- Mỗi PR có thay đổi trong `mobile/`: chạy test `shared`, Android lint, build APK debug (tải về ở tab Actions → Artifacts).
- Khi phát hành phiên bản (`v0.1.0`…): build APK release trỏ tới `MOOMOO_API_URL` (biến của repo, đặt bằng địa chỉ `https://….onrender.com` của API trên Render) và đính kèm vào trang Release để giám khảo tải về cài.
- APK demo được ký bằng debug key để cài trực tiếp được. Không dùng bản này để đưa lên Play Store.

## Quy ước khi code

- Logic (gọi API, xử lý dữ liệu, định dạng tiền) đặt trong `shared/commonMain` và có test trong `shared/commonTest` (`kotlin.test`, Turbine cho `Flow`, Ktor `MockEngine` thay cho server thật).
- `composeApp` chỉ chứa giao diện và ViewModel; không tự tính tiền chia, luôn lấy kết quả từ API.
- Tiền là `Vnd` (`Long`), hiển thị bằng `formatVnd()`.
- Thêm thư viện mới: khai báo trong `gradle/libs.versions.toml`, không ghi phiên bản trực tiếp trong `build.gradle.kts`.

Quy ước nhánh và PR chung của repo ở [CONTRIBUTING.md](../CONTRIBUTING.md).
