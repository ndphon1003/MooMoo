# Cách làm việc trong repo MooMoo

## Nhận việc

Mọi việc nằm ở tab **Issues**, chia theo milestone:

| Milestone               | Nội dung                                                            |
| ----------------------- | ------------------------------------------------------------------- |
| M0 Việc gấp             | Đăng ký đội, câu hỏi cho BTC, kiểm tra AWS Sandbox (đã xong)        |
| M1 Nền móng             | Khung dự án, database, logic tiền, hạ tầng, CI                      |
| M2 Luồng chính          | Task P0 và P1: chat → lên đơn → hóa đơn → chốt → công nợ → trả tiền |
| M3 Hoàn thiện & nộp bài | Task P2, kiểm thử, tài liệu, slide, video, nộp trước 03/12          |

Backlog chia thành 10 epic (#38 đến #47), mỗi epic là một module, các task là sub-issue của epic. Tên task có mã module (`GR-01`, `OR-03`…), nhãn `P0`/`P1`/`P2` cho độ ưu tiên (làm P0 trước).

| Người | Phụ trách                                                                       |
| ----- | ------------------------------------------------------------------------------- |
| Phôn  | 01 User, 04 Menu, 05 AI Order, 06 AI Bill, 10 Dashboard                         |
| Vũ    | 02 Group, 03 Chat & Plan, 07 Bill Splitting & Voucher, 08 Debt, 09 MoMo Payment |
| Thảo  | Kiểm thử (E2E trên điện thoại thật) và video demo                               |

Nhãn `owner:...` cho biết ai phụ trách. Nhận một issue thì tự gán tên mình vào để người khác không làm trùng.

## Nhánh và PR

1. Tạo nhánh từ `main` mới nhất, đặt tên theo phần việc: `backend/...`, `mobile/...`, `infra/...`, `docs/...`.
2. Commit nhỏ, mô tả rõ thay đổi.
3. Trước khi mở PR, chạy:
   - `pnpm check` nếu sửa TypeScript (`apps/`, `packages/`, `infra/`)
   - `./gradlew :shared:testDebugUnitTest :composeApp:assembleDebug` trong `mobile/` nếu sửa app
4. Mở PR vào `main`, ghi `Closes #<số issue>` trong mô tả để issue tự đóng khi merge.
5. Cần CI xanh và ít nhất một người khác duyệt trước khi merge. Không push thẳng lên `main` hay `release`.

Đổi schema database: luôn commit file migration cùng thay đổi schema, để máy khác và AWS tạo được đúng bảng.

## Cấu trúc code theo tính năng

Mỗi module có một thư mục ở cả API và app, cùng tên: `users`, `groups`, `plans`, `menus`, `orders`, `bills`, `splits`, `debts`, `payments`, `dashboard` (bảng đầy đủ ở [apps/api/src/features/README.md](apps/api/src/features/README.md)):

- API: `apps/api/src/features/<tên>/` (service, schema Zod, test). Route trong `apps/api/app/api/**` chỉ đọc input, gọi service và trả JSON. Xem [apps/api/src/features/README.md](apps/api/src/features/README.md).
- App: `mobile/shared/.../feature/<tên>/` (model, repository) và `mobile/composeApp/.../feature/<tên>/` (màn hình, ViewModel). Xem [mobile/README.md](mobile/README.md).
- Phần dùng chung: `apps/api/src/lib/` (http, sau này thêm db, storage, ai) và `mobile/shared/.../core/`.

Một feature không import file bên trong feature khác (ESLint chặn bên API). Mỗi người nhận một feature thì ít khi sửa chung file với người khác.

## Quy tắc về tiền trong code

- Tiền luôn là số nguyên VND. Không dùng số thực, không làm tròn kiểu `Math.round(x * 0.1)`.
- Chia một khoản cho nhiều người phải có quy tắc rõ cho phần dư lẻ đồng, và tổng các phần luôn khớp số thực trả.
- Server quyết định kết quả chia tiền; app chỉ hiển thị.
- Mọi code tính tiền phải có test.

## Quy tắc chi phí AWS

- Code và chạy thử hằng ngày **trên máy** (Postgres trong Docker, AI mock, ảnh lưu local). Không bật dịch vụ AWS để chạy liên tục.
- Chỉ deploy khi phát hành phiên bản (xem dưới). Lịch dự kiến: tạo hạ tầng khoảng 01/12, xóa sau chung kết 11/12.
- Trần chi phí 20 USD/tháng có sẵn trong hạ tầng; không gỡ hay nâng nếu cả đội chưa đồng ý.
- Code gọi AI phải tự giới hạn số lượt gọi, vì AWS cập nhật chi phí chậm vài giờ.
- Không ghi mật khẩu, access key hay token vào repo, issue hay chat. Dùng Secrets Manager hoặc biến của GitHub.

## Phát hành

1. Trên GitHub: **Releases → Draft a new release**, tạo tag mới dạng `v0.1.0` từ `main`.
2. Bấm **Publish release** (không chọn pre-release).
3. Workflow `Release` chạy lại mọi kiểm tra, rồi deploy API lên AWS và đính kèm APK vào trang Release.

Sau **03/12 23:59:59** (giờ Việt Nam) workflow tự từ chối phát hành, đúng luật cuộc thi. Chỉ đặt biến repo `ALLOW_AFTER_FREEZE=true` khi BTC cho phép.

Chi tiết hạ tầng và cách deploy lần đầu ở [infra/README.md](infra/README.md).
