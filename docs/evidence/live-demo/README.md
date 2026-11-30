# Live demo run without mocks: 2026-11-30

The API ran locally (`next dev -p 3040`) against the shared Supabase database in ap-southeast-1, with
`AI_PROVIDER=bedrock` and `BEDROCK_MODEL_ID=global.amazon.nova-2-lite-v1:0` (Bedrock API key in the
API process env only). `DEMO_MODE=false`, so the app used real phone and password login. The APK was a
debug build pointed at `http://10.0.2.2:3040`. It ran on emulator-5554 with three accounts registered
for this test (An, Bình, Chi).

The menu and bill are real Highlands Coffee photos that Vũ supplied.

![overview](overview.png)

| Step                                                        | Result                                                                                                                                                                                                                          |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Menu photo](01-menu-highlands.png)                         | Read in about 13 s. 27 items with the correct Nhỏ/Vừa/Lớn prices. Four cakes from the second pastry column were missed (Mousse Cacao, Phô Mai Trà Xanh, Phô Mai Caramel, Sô-Cô-La Highlands), and two combo names were misread. |
| [Plan chat](02-plan-chat.png)                               | Messages from three members arrived live.                                                                                                                                                                                       |
| [AI order](03-ai-order.png)                                 | Correct on the first try: 4 items for 3 people, 178.000 ₫, in about 23 s.                                                                                                                                                       |
| [Bill photo](04-bill-read.png)                              | Read in about 7 s: bill number, time, 4 lines, MoMo voucher −20.000 ₫, 158.000 ₫ paid. Every line was matched to the right person. This needed the fix in this PR.                                                              |
| [Split](05-split.png)                                       | The voucher is split by item price: Chi 74.562 ₫, Bình 43.494 ₫, An 39.944 ₫. The amounts add up to 158.000 ₫.                                                                                                                  |
| [Transfer](06-transfer.png) / [after](07-after-payment.png) | Bình paid An 43.494 ₫ from a simulated MoMo wallet. Bình's debt went to 0 ₫.                                                                                                                                                    |

## Problems found

- **Dated bills failed (fixed here).** Nova returns the printed time without a zone
  (`2025-01-24T14:37:00`). The receipt schema rejected that, so every bill showed "Chưa đọc được".
- **AI order accuracy on Nova 2 Lite is uneven.** On a synthetic chat, "À thêm cho mình 1 bánh flan
  nữa" from one member was merged into another member's line. The review validator rejected it
  (`invalid_ai_review: source`) on all 6 tries, before a clarifying message was added.
- **New accounts have a 0 ₫ simulated wallet, and there is no top-up.** The test accounts' simulated
  balances were set directly in the database.
- **Split amounts are not rounded** (74.562 ₫). They are correct, but may look odd in a demo.
