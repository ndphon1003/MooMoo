# Database

Postgres trên **Supabase** (bản online) và Postgres 16 trong Docker (local, CI). Schema theo tab "schema" (Database Schema V1) trong tài liệu grooming: 31 bảng + 3 view công nợ.

| File                                                 | Nội dung                                                                                       |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `schema.prisma`                                      | Model Prisma cho 31 bảng (tên bảng/cột snake_case trong DB, camelCase trong TypeScript)        |
| `migrations/…_001_users` → `…_010_demo_fixture_runs` | 10 migration theo đúng thứ tự đề xuất trong tài liệu                                           |
| `tests/debt-views.sql`                               | Kiểm tra 3 view công nợ trên dữ liệu mẫu (chạy trong transaction rồi rollback), CI chạy mỗi PR |

Migration 010 thêm `demo_fixture_runs` để theo dõi phiên demo hiện hành và phiên đã lưu trữ.
Các migration 001–009 được giữ nguyên. Xem [User Management integration tests](tests/USER-MANAGEMENT.md).

## Lệnh

Chạy trong `apps/api` (hoặc `pnpm --filter api <lệnh>` từ gốc). Đọc `apps/api/.env.local`.

| Lệnh                 | Việc                                                                               |
| -------------------- | ---------------------------------------------------------------------------------- |
| `pnpm db:migrate`    | Áp migration lên Postgres local; sửa `schema.prisma` rồi chạy để tạo migration mới |
| `pnpm db:status`     | Xem migration nào đã chạy                                                          |
| `pnpm db:reset`      | Xóa sạch DB local và chạy lại mọi migration                                        |
| `pnpm db:studio`     | Mở Prisma Studio để xem dữ liệu                                                    |
| `pnpm db:test-views` | Chạy `tests/debt-views.sql` (cần `psql`)                                           |
| `pnpm db:deploy`     | Chỉ áp migration đã có (Render chạy lệnh này trong bước build mỗi lần deploy)      |

## Hai connection string

| Biến           | Local (Docker)                                     | Supabase                                                            | Ai dùng          |
| -------------- | -------------------------------------------------- | ------------------------------------------------------------------- | ---------------- |
| `DATABASE_URL` | `postgresql://moomoo:moomoo@localhost:5432/moomoo` | Transaction pooler, cổng 6543, `?pgbouncer=true&connection_limit=1` | App lúc chạy     |
| `DIRECT_URL`   | giống `DATABASE_URL`                               | Session pooler, cổng 5432                                           | `prisma migrate` |

Lấy hai chuỗi này ở Supabase dashboard → **Connect → ORMs → Prisma**, rồi đặt vào tab Environment của service trên Render ([hướng dẫn deploy](../../../README.md#deploy-api-lên-render)). Mật khẩu `moomoo` ở local chỉ dùng trên máy và trong CI, không phải bí mật.

## Quy ước

- PK là UUID, Postgres tự sinh (`gen_random_uuid()`).
- Tiền là `BIGINT` đồng, bên TypeScript là `bigint`. Khi trả JSON cho app, đổi sang `number` sau khi kiểm tra `Number.isSafeInteger`, hoặc gửi dạng chuỗi. Không dùng số thực.
- Status/type là `TEXT` + `CHECK` (không dùng enum của Postgres), giá trị ghi trong comment `///` của từng cột.
- Mọi thứ thuộc một nhóm trỏ tới `group_members.id` (thành viên), không trỏ thẳng tới `users`.
- Không xóa cứng dữ liệu tài chính: FK mặc định `RESTRICT`. Sửa order/bill đã chốt bằng cách tạo bản mới (`version`, `previous_*_id`).
- `group_messages.plan_id` có FK ở migration 003 (sau khi có bảng `plans`), như tài liệu ghi.

## Phần viết tay trong migration

Prisma không diễn tả được những thứ sau, nên chúng được viết tay ở cuối mỗi `migration.sql`. Prisma bỏ qua chúng khi so sánh, nên CI vẫn kiểm tra được migration khớp `schema.prisma`.

- **CHECK**: giá trị status/type; số lượng > 0; tiền không âm (trừ `menu_item_options.additional_price`); `final_amount = item_amount - discount_amount + fee_amount`; dòng `ITEM` của `bill_split_details` phải có match, dòng `DISCOUNT`/`FEE` phải có adjustment; settlement `REVERSAL` phải trỏ tới khoản gốc, `NETTING` phải có `netting_batch_id`; người trả khác người nhận.
- **Index một phần**: mỗi plan chỉ có một order `CONFIRMED`.
- **RLS**: bật cho mọi bảng (kể cả `_prisma_migrations`), không có policy. Supabase mở schema `public` qua Data API bằng khóa `anon`; RLS chặn đường đó. App kết nối bằng user chủ bảng nên không bị RLS ảnh hưởng.
- **View công nợ** (migration 008), đều `security_invoker` để cũng bị RLS chặn:
  - `v_outstanding_debts`: mỗi phần chia của bill `CONFIRMED` hiện hành (chưa có bản sửa), trừ phần của chính người ứng tiền. `settled_amount` cộng các khoản `PAYMENT`/`NETTING` trên phần chia đó và các bản cũ của nó (`previous_split_id`), bỏ các khoản đã bị `REVERSAL`.
  - `v_net_debts`: bù trừ từng cặp trong cả nhóm, mỗi cặp một dòng theo chiều đang nợ. Muốn bù trừ trong một plan thì lọc `v_outstanding_debts` theo `plan_id` trước rồi mới cộng.
  - `v_user_balances`: mọi thành viên, số sẽ nhận và số phải trả sau bù trừ.

  Prisma Client không có model cho view, đọc bằng `db.$queryRaw`.

## Chỗ tự quyết khi tài liệu chưa ghi rõ

Sửa trong `schema.prisma` + migration nếu nhóm chốt khác.

| Chỗ                                                   | Đã chọn                                                                                                          |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `bill_discrepancies.type`                             | `ITEM`, `PRICE`, `QUANTITY`, `MEMBER`, `TOTAL` (theo mô tả "món, giá, số lượng, người gọi, tổng tiền")           |
| `orders.processing_status`, `bills.processing_status` | Cùng bộ giá trị với `menus`: `PENDING`, `PROCESSING`, `READY`, `FAILED`                                          |
| Giá trị mặc định                                      | Status bắt đầu ở `DRAFT`/`PENDING`/`OPEN`/`PROPOSED`/`ACTIVE`; tổng tiền của bill mặc định 0 lúc AI còn đang đọc |
| `users.email` không phân biệt hoa thường              | Lưu chữ thường (CHECK) + UNIQUE                                                                                  |
| `bills.order_id`                                      | Bắt buộc như tài liệu. Nếu bill nhập tay không cần order thì đổi thành nullable                                  |
| "Thành viên phải cùng group", "món phải cùng plan"    | Backend kiểm tra trong transaction (tài liệu cho phép), chưa dùng composite FK                                   |
| `outstanding_amount` âm                               | Giữ nguyên số âm khi bill bị sửa giảm sau khi đã trả; quy tắc hoàn tiền vẫn cần chốt (tài liệu đã ghi)           |

## So với schema Prisma cũ

Schema cũ (commit `5a73d6d`, đã gỡ khỏi `main` ở PR #86) khác nhiều: `Member` gộp user và thành viên, ID dạng cuid, tiền `Int`, enum Postgres, `Invoice`/`MemberShare` thay cho bill/split có revision, không có menu theo ảnh, ambiguity, discrepancy, settlement hay view công nợ. Schema mới thay hoàn toàn, không có dữ liệu cũ cần chuyển.

## Wallet Management (migration 009)

Mỗi user có đúng một ví mô phỏng, tự tạo bằng trigger `AFTER INSERT` trong cùng transaction. Migration backfill ví số dư 0 cho user cũ. Không tạo ví bằng nested Prisma create; đọc ví qua `user.wallet` sau khi tạo user. Prisma khai báo quan hệ phía User là optional vì FK nằm ở Wallet; trigger đảm bảo provisioning. Số điện thoại ví đồng bộ khi đổi số điện thoại user. Không xóa ví hoặc đổi chủ ví độc lập; FK RESTRICT cũng ngăn hard-delete user. Seed demo có thể cập nhật balance riêng (không tự cấp tiền thật). RLS không policy như các bảng khác. Test SQL `tests/wallets.sql` chạy trong CI. Chưa triển khai API chuyển tiền.

Migration `011_order_menus`: một order version tham chiếu nhiều menu của cùng plan qua `order_menus`.
Backfill menu cũ và menu được tham chiếu bởi các order item hiện có trước khi bỏ `orders.menu_id`.
Bảng mới bật RLS, không có policy; API kiểm tra cùng plan. Không reset dữ liệu.

Migration 015 adds `order_item_add_requests` (RLS; composite order/request key) without changing existing orders. Both `db:migrate` and `db:deploy` run the migration 011 cutover guard; for shared databases use only `db:deploy` with the correct environment. Before an existing legacy schema is upgraded, stop old API instances, verify a backup and set `ORDER_SCHEMA_CUTOVER_APPROVED=true` explicitly. Never use `db:reset` or `db push` on shared databases. Raw Prisma CLI bypasses the script and is reserved for isolated shadow-schema validation.
