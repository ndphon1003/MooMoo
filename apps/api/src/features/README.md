# Features

Mỗi thư mục ở đây là một phần nghiệp vụ, khớp với các nhóm issue M2:

| Thư mục     | Nội dung                                             |
| ----------- | ---------------------------------------------------- |
| `groups/`   | Nhóm, thành viên, plan, tin nhắn chat                |
| `orders/`   | Lên đơn bằng AI, sửa, duyệt                          |
| `invoices/` | Hóa đơn: ảnh hoặc nhập tay, xác nhận phần mình, chốt |
| `debts/`    | Công nợ, yêu cầu thanh toán, xác nhận đã trả         |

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
- Logic tính tiền (chia bill, voucher, công nợ) viết một lần ở chỗ dùng chung và có test, không viết lại trong từng feature.
