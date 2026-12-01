# Full flow on OpenAI gpt-4.1: 2026-12-01

This run used the same setup as [live-demo](../live-demo/README.md): the shared Supabase DB, real login,
and the real Highlands menu and bill photos. The AI was `AI_PROVIDER=openai` with
`OPENAI_MODEL=gpt-4.1`, because the Bedrock token had expired. The key was set in the API process
env only.

![overview](overview.png)

| Step                                                    | Result                                                                                                                                             |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Group, plan, chat                                       | Worked. A new group "Highlands Test" with An, Bình and Chi.                                                                                        |
| Menu photo                                              | 31 items in about 20 s, with 7 errors (see below).                                                                                                 |
| AI order                                                | The right 4 items and sizes for 3 people, in about 17 s. Bình's PhinDi Vừa was priced 55.000 ₫ because of the menu error (the bill says 49.000 ₫). |
| Bill photo                                              | Read correctly in about 10 s: 4 lines, MoMo voucher −20.000 ₫, 158.000 ₫, 14:37 24/01.                                                             |
| [Bill matching, before the fix](03-bill-before-fix.png) | Only Pate was matched. The other 3 lines showed "Chưa có người".                                                                                   |
| [Bill matching, after the fix](04-bill-after-fix.png)   | All 4 lines matched. The 55k-vs-49k price and 3 name differences were flagged for "Đúng rồi". The split uses the bill price.                       |
| Confirm and pay                                         | The bill was confirmed. Chi paid An 74.562 ₫ from a simulated MoMo wallet. Chi's debt in this group went to 0.                                     |

## Menu read errors (gpt-4.1)

- PhinDi Hạnh Nhân, Kem Sữa and Choco: Vừa came out as +10.000 ₫ and 14oz. The photo shows +4.000 ₫ and 12oz.
- Phin Đen Đá: Vừa and Lớn came out as +10.000 / +16.000 ₫. The photo shows +6.000 / +10.000 ₫.
- Phô Mai Chanh Dây and Bánh Su Kem: 35.000 ₫ instead of 29.000 ₫.
- "Mousse Dâu" instead of Mousse Đào, and "Sữa Chua Highlands" instead of Sữa Chua Phô Mai.
- Combo Chuyện Trò Lớn: +9.000 ₫ instead of +10.000 ₫.
