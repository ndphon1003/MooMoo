# Debt aggregation (DB-01)

`GET /api/groups/:groupId/debts` requires a bearer token and active membership of a visible
group. Invalid, inaccessible and archived groups return 404 `group_not_found`. The response is:

```json
{
  "groupId": "group-uuid",
  "myMemberId": "member-uuid",
  "receivable": "110000",
  "payable": "0",
  "debts": [
    {
      "payer": { "memberId": "payer-uuid", "userId": "user-uuid", "displayName": "Vũ", "avatarKey": null },
      "receiver": {
        "memberId": "member-uuid",
        "userId": "user-uuid",
        "displayName": "Phôn",
        "avatarKey": null
      },
      "amount": "110000"
    }
  ]
}
```

Amounts are strings of integer VND. Each row is one netted pair across all plans. The response
includes the whole group's pairs, including past members when their historical debt remains. The
caller totals are calculated from those same rows. An empty group returns zero totals and `[]`.
The `v_net_debts` view derives balances from current confirmed bills and subtracts valid settlements;
no draft bills or reversed settlements are counted. Plan filters and source-bill details are separate
DB-03 work and this endpoint does not yet expose them.

## Chi tiết theo plan và bill gốc (DB-03)

`GET /api/groups/:groupId/debt-details?planId=<uuid>` trả từng cặp sau bù trừ trong phạm vi
được chọn; bỏ `planId` để bù trừ **tất cả** plan trong nhóm và lấy khoản chuyển ròng duy nhất
cho mỗi cặp. Mỗi dòng chứa các bill nguồn, số còn thiếu trước bù trừ và cờ `offset` cho khoản
ngược chiều. Tổng trong một plan chỉ để đối chiếu và không phải khoản cần chuyển của toàn nhóm.
Các cặp đã bù trừ hết không xuất hiện trong danh sách còn nợ.

`GET /api/groups/:groupId/bills/:billId` trả chi tiết bill đã chốt trong cùng nhóm, gồm plan,
người trả, món, số tiền và phần mỗi người. Cả hai endpoint yêu cầu thành viên đang hoạt động;
không trả bill nháp, tài nguyên nhóm khác hoặc storage key của ảnh.

Thêm `memberId=<uuid>` để chỉ giữ các cặp mà thành viên đó trả hoặc nhận (DB-03). Bộ lọc áp dụng
sau bù trừ nên số tiền mỗi cặp giống khi không lọc; có thể kết hợp với `planId`.

Thanh toán (PM-01..04) chuyển vào ví MoMo mô phỏng gắn với tài khoản người nhận (US-03,
`resolveRecipientWallet`). Kết quả giao dịch và yêu cầu thanh toán trả `receiverWallet`
`{ walletMode: "simulated", phoneNumber: "••• 0001" }`; không bao giờ trả số điện thoại đầy đủ.
