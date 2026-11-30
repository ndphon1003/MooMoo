# OpenAI provider: live run on 2026-11-30

Local API (`next dev`, port 3031) on a fresh demo database `moomoo_demo_openai`, with
`AI_PROVIDER=openai` and `OPENAI_MODEL=gpt-4.1-mini`. The key was set only in the API process
environment. All inputs are synthetic: the two images below were generated for this test, and the
chat came from the seeded demo accounts in the "Demo Sasin" group (AI consent turned on by the owner).

## Menu read (`POST /plans/:id/menus/extract`, 5.1 s)

Input: [synthetic-menu.png](synthetic-menu.png). Response `provider: "openai"`:

| Item              | Base price | Options                                            |
| ----------------- | ---------- | -------------------------------------------------- |
| Trà sữa trân châu | 35000      | SIZE M +0, SIZE L +10000, TOPPING Thạch dừa +5000, |
|                   |            | TOPPING Kem cheese +10000                          |
| Trà đào cam sả    | 39000      | same sizes and toppings                            |
| Cà phê sữa đá     | 29000      | none                                               |
| Bánh flan         | 15000      | none                                               |

## AI order from plan chat (`POST /plans/:id/orders/generate`, 13–17 s)

Chat: "Cho mình 1 trà sữa trân châu size L nhé" / "Mình lấy cà phê sữa đá" /
"Cho mình trà đào cam sả size M thêm thạch dừa" / "À thêm 1 bánh flan nữa".

Result: Trà sữa trân châu L 45000 (member 1), Cà phê sữa đá 29000 and Bánh flan 15000 (member 2),
Trà đào cam sả M + Thạch dừa 44000 (member 3), no ambiguities.

Reliability: before strict function calling, 3 of 7 runs failed because gpt-4.1-mini corrupted a
UUID (one extra character). After switching to `strict: true`, 8 of 9 runs succeeded; the one failure
was a `source` review inconsistency, which the API reports as a retryable 422 rather than guessing.

## Bill read and matching (`extract` 3.3 s, `reconcile` 2.2 s)

Input: [synthetic-receipt.png](synthetic-receipt.png), uploaded against the confirmed order above.

- Read: HD-0043, total 133000; lines Trà sữa trân châu - Size L 45000, Cà phê sữa đá 29000,
  Trà đào cam sả - Size M 39000, Thạch dừa 5000, Bánh flan 15000.
- Match (`match_bill` on OpenAI): every drink and the flan matched the right order line. The separate
  "Thạch dừa" receipt line stayed unmatched, so reconciliation raised a PRICE (44000 vs 39000) and a
  MEMBER discrepancy for the buyer to resolve, as designed.

A second receipt against the seeded "Mì cay Sasin" order read correctly (HD-0042, 149000 − 10000 = 139000) and matched nothing, which is correct because that order has no drinks.
