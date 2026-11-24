# Features

Mỗi thư mục ở đây là một module, khớp với một epic trong backlog:

| Thư mục      | Epic                              | Task      | Nội dung                                                |
| ------------ | --------------------------------- | --------- | ------------------------------------------------------- |
| `users/`     | #38 · 01 User Management          | US-01..03 | Đăng nhập, hồ sơ, gắn tài khoản MoMo                    |
| `groups/`    | #39 · 02 Group Management         | GR-01..06 | Nhóm, link mời, thành viên, rời nhóm, quyền cho AI      |
| `plans/`     | #40 · 03 Chat & Plan Management   | CP-01..06 | Plan, chat trong plan, tiến độ, tin nhắn hệ thống       |
| `menus/`     | #41 · 04 Menu Management          | MN-01..04 | Ảnh hoặc nhập tay menu, AI trích xuất, sửa              |
| `orders/`    | #42 · 05 AI Order Management      | OR-01..08 | AI đọc chat lên đơn, hỏi lại món mơ hồ, duyệt, gộp món  |
| `bills/`     | #43 · 06 AI Bill Management       | BL-01..08 | Ảnh hoặc nhập tay bill, AI ghép với đơn, báo lệch, chốt |
| `splits/`    | #44 · 07 Bill Splitting & Voucher | SP-01..04 | Chia voucher, chia bill, giải thích, làm tròn VND       |
| `debts/`     | #45 · 08 Debt Management          | DB-01..04 | Công nợ, bù trừ theo cặp, tính lại                      |
| `payments/`  | #46 · 09 MoMo Payment Integration | PM-01..05 | Yêu cầu trả tiền, chuyển qua MoMo, xác nhận, nhắc nợ    |
| `dashboard/` | #47 · 10 Dashboard                | DS-01..02 | Tổng quan, việc cần làm                                 |

Tạo thư mục khi bắt đầu làm tính năng đó, theo mẫu:

```
src/features/orders/
  index.ts          # chỉ export những gì nơi khác được dùng
  schema.ts         # Zod: kiểm tra input của API và output của AI
  service.ts        # logic: đọc/ghi database, tính tiền
  service.test.ts
```

Route trong `app/api/**/route.ts` chỉ làm 3 việc: đọc input, gọi service, trả JSON qua `route()` trong `src/lib/http.ts`:

```ts
import { route } from '@/lib/http';
import { getGroup } from '@/features/groups';

export const GET = route(async (_req: Request, { params }: { params: Promise<{ id: string }> }) =>
  getGroup((await params).id),
);
```

Quy tắc (ESLint kiểm tra):

- Route không import `@/lib/db` hay `@prisma/client`; mọi truy cập database nằm trong `service.ts`.
- Feature khác chỉ import qua `@/features/<tên>` (file `index.ts`), không import file bên trong như `@/features/orders/service`.
- Logic tính tiền nằm ở `splits` (chia bill, voucher) và `debts` (công nợ); feature khác gọi qua `index.ts` của chúng, không tự tính lại.
