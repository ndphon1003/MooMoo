# MooMoo mobile (Kotlin Multiplatform)

Một codebase Kotlin cho Android và iOS, giao diện bằng Compose Multiplatform. App gọi API trong `apps/web`; mọi phép tính tiền do server quyết định.

## Cấu trúc

| Module       | Nội dung                                                                                                                                                                                                             |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shared`     | Logic dùng chung, không có UI: model, `ApiClient` (Ktor + kotlinx.serialization), repository trả về `Flow`, định dạng tiền VND. Phần riêng từng nền tảng chỉ nằm trong `androidMain` / `iosMain` (`expect`/`actual`) |
| `composeApp` | Màn hình Compose dùng chung (`commonMain`), ViewModel, điểm vào Android (`MainActivity`) và iOS (`MainViewController`)                                                                                               |

Phiên bản thư viện nằm hết trong `gradle/libs.versions.toml`.

## Chạy trên Android

Cần Android Studio (bản mới, có Kotlin Multiplatform plugin) và JDK 17.

1. Ở thư mục gốc repo: `pnpm local:setup && pnpm dev` để bật API ở `http://localhost:3000`.
2. Mở thư mục `mobile/` bằng Android Studio, chọn cấu hình `composeApp`, chạy trên emulator.
   Bản debug gọi `http://10.0.2.2:3000`, tức là máy tính của bạn khi nhìn từ emulator.
3. Màn hình đầu tiên hiện trạng thái máy chủ (database, AI). Thấy "Máy chủ đang chạy" là đã nối được.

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
- Khi phát hành phiên bản (`v0.1.0`…): build APK release trỏ tới `MOOMOO_API_URL` (biến của repo, đặt bằng `WebUrl` mà `cdk deploy` in ra) và đính kèm vào trang Release để giám khảo tải về cài.
- APK demo được ký bằng debug key để cài trực tiếp được. Không dùng bản này để đưa lên Play Store.

## Quy ước khi code

- Logic (gọi API, xử lý dữ liệu, định dạng tiền) đặt trong `shared/commonMain` và có test trong `shared/commonTest` (`kotlin.test`, Turbine cho `Flow`, Ktor `MockEngine` thay cho server thật).
- `composeApp` chỉ chứa giao diện và ViewModel; không tự tính tiền chia, luôn lấy kết quả từ API.
- Tiền là `Vnd` (`Long`), hiển thị bằng `formatVnd()`.
- Thêm thư viện mới: khai báo trong `gradle/libs.versions.toml`, không ghi phiên bản trực tiếp trong `build.gradle.kts`.

Quy ước nhánh và PR chung của repo ở [CONTRIBUTING.md](../CONTRIBUTING.md).
