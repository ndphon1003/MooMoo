# AI Bill Management & Bill Splitting (BL-01–08, SP-01–04)

Backend-only implementation. All endpoints require a bearer token and active group membership;
only the active plan buyer may mutate receipts. A confirmed order in the same plan is required.
The bill and split schema (migrations 006 and 007) is reused; migration 016 adds lifecycle safeguards.

| Method | Path (relative to /api/plans/:planId/bills) | Purpose                                                               |
| ------ | ------------------------------------------- | --------------------------------------------------------------------- |
| POST   | /image?orderId=UUID&requestId=UUID          | Upload one multipart file named image (JPEG, PNG or WebP, max 3.5 MB) |
| POST   | /:billId/extract                            | Read uploaded receipt via Bedrock                                     |
| POST   | /                                           | Enter receipt manually                                                |
| POST   | /:billId/reconcile                          | AI matching, adjustment allocation and split preview                  |
| PATCH  | /:billId                                    | Replace draft receipt, assignments and recalculate split              |
| POST   | /:billId/confirm                            | Review and confirm                                                    |
| POST   | /:billId/revise                             | Start a new draft version of a confirmed bill (DB-04)                 |
| GET    | /                                           | List plan receipts                                                    |
| GET    | /:billId                                    | Receipt details                                                       |
| GET    | /:billId/image                              | Authorized original image                                             |

Use a client-generated UUID requestId for each new receipt. A repeated image upload with the same
request ID and bytes is safe. Manual creation retries return the current equivalent resource.
A different request ID with the same image checksum is rejected.

Manual input body:

```json
{
  "requestId": "00000000-0000-4000-8000-000000000001",
  "orderId": "00000000-0000-4000-8000-000000000002",
  "receipt": {
    "merchantName": "Highlands",
    "billNumber": "001",
    "subtotal": 35000,
    "totalDiscount": 5000,
    "totalFee": 0,
    "totalAmount": 30000,
    "items": [{ "itemName": "Cà phê", "quantity": 1, "unitPrice": 35000, "totalAmount": 35000 }]
  }
}
```

Money in requests is integer VND; money in responses is a decimal string. Line amounts are gross
before discount; member split amounts are calculated by the backend. The API preserves the original
image and allows manual correction if extraction fails.

Extraction uses a dedicated Vietnamese prompt with a nullable AI-only schema. Unreadable essential
fields are completed only when uniquely determined by integer arithmetic. Unresolved fields or an
empty receipt fail with bill_unreadable and safe schema field paths; the original image remains available.
Printed variants are retained in itemName; discounts and fees remain aggregate amounts. No voucher
codes or eligibility are inferred. Printed arithmetic discrepancies are preserved for correction.

Extraction and manual intake without explicit matches save receipt fields and bill_items only.
READY means the receipt is readable, not reconciled. Call POST /:billId/reconcile with the latest
expectedRevision after extraction, before confirmation. Nova 2 Lite proposes order IDs for every
receipt line, including exact names. Backend only validates candidates, expands identical
configurations conservatively, derives member IDs from confirmed order items and computes discrepancies.
No model suggestion means no match; ambiguous variants and partial shared quantities remain unassigned.
Semantic aliases not verified by deterministic checks remain ITEM discrepancies for human review.
Reconciliation replaces matches, discrepancies, adjustments and splits and preserves OCR fields and bill item IDs.
Run it before manual review. AI never calculates payable amounts or chooses a member for an ambiguous
partial line. A complete explicit manual assignment can replace the AI step. For review, PATCH accepts expectedRevision, receipt and matches (each entry includes
billIndex, orderItemId or null for an extra item, memberId and quantity). Bill indices are zero-based
in the returned items array. The backend recalculates all differences, gross allocated amounts and split previews.
Confirm accepts expectedRevision, reviewed: true and resolutions (each entry includes discrepancyId
and a reason). Arithmetic errors and unassigned quantities must be corrected, not acknowledged.
Missing order quantities can be acknowledged as not present on this receipt because a plan may
contain multiple receipts. Other confirmed receipts' quantities cannot be reused. Concurrent
confirmation uses serializable transactions; a stale draft must be reviewed again.

The reconcile and PATCH requests optionally accept allocation: { method: "PROPORTIONAL" | "EQUAL", billIndices?: number[] }.
Default: proportional discount across all receipt items by member gross; optional indices select eligible
items. Equal means equal among members with positive eligible amounts; an excessive equal discount is
rejected rather than producing a negative eligible share. Fees use proportional gross (equal for zero
subtotal). Integer largest-remainder allocation guarantees the sum of final amounts equals actual paid.
A prior selected allocation is preserved unless explicitly changed; editing receipt lines requires reselecting
indices. Blocking discrepancies produce no splits. GET returns splits, adjustment breakdowns and splitStatus.
Confirm requires the stored split to equal recalculated amounts; it confirms adjustments and the bill
atomically. Debt views exclude draft bills and the payer's own share.

Confirmed financial rows are never changed in place. To correct a confirmed bill, revise it (DB-04, below). AI_PROVIDER=mock returns a fixed development
receipt and simulated exact-name/variant suggestions, not real AI; production requires a real provider (`bedrock`, or `openai` with `OPENAI_API_KEY` and optional `OPENAI_MODEL`).

### Lifecycle and safeguards (migration 016)

- DELETE /:billId discards a draft, clears financial children and keeps a tombstone. GET/list hide it;
  old request IDs cannot recreate it. The image is removed after commit; cleanup failures are reported
  as cleanupPending and can be retried by DELETE. Receipt objects are retained separately from menus.
- Retrying manual creation with the same normalized payload and request ID returns the current bill.
  Old bills without a creation hash cannot be safely retried. Discarded IDs cannot be reused.
- Reconcile requires overwrite: true if any prior matching or discrepancy exists. A durable reservation
  prevents parallel inference; failed or expired reservations do not erase reviewed data. The daily
  limit is 30 extraction/reconciliation attempts per plan, including discarded bills.
- GET bill details reports duplicateCandidates. Same image checksum or the same case-insensitive merchant/number
  in the same plan (unless distinct purchase dates are known) is rejected at confirmation. Normalized identity,
  identical receipt content, or suspicious matching totals
  requires duplicateReview: { ids: [...], reason: "..." } matching all current suspected bill IDs.
- Missing QUANTITY discrepancies can be resolved with notPurchased: true to explicitly waive the remaining
  quantity; ordinary acknowledgement means another receipt may cover it. Plan coverage reports ordered,
  purchased, unpurchased and remaining quantities. Partial coverage remains BILL_ADDED.
- Group departure blocks draft obligations and outstanding confirmed-order quantities in active plans.
  Confirmation also rejects a draft whose original payer was already inactive.
  POST /api/plans/:planId/cancel-unpurchased with reviewed: true and a reason cancels a plan with no live
  receipts, after the buyer verifies nothing was purchased.
- AI consent is chat-access consent (groups/consent.ts). Receipt OCR and matching do not read chat;
  member IDs are not sent to Bedrock for matching. Manual entry remains independent of AI.

### Review hardening (017)

- POST /api/plans/:planId/complete-purchases accepts reviewed: true, reason and expectedRevision from purchaseRevision in GET plan. Closes only purchases, not settlement; remaining quantities are audited on the plan. Confirmed financial rows remain immutable.
- DELETE /:billId?expectedRevision=<revision> requires the current revision; retrying a discarded bill remains idempotent, including after plan closure.
- Optional purchasedAt in receipt is an ISO timestamp with timezone; unknown identity dates require human duplicate review rather than automatic rejection.
- AI limits: 30 per plan, 100 per user and 200 per group per rolling day. Creation is limited to 200 bills per plan per day, including discarded bills.
- Bill images no longer expire with menu images. Existing deleted objects cannot be restored by deployment.

- Repeated printed lines can be grouped for matching only when their variant, price and discount eligibility are identical; partial shared purchases still require manual assignment.

- For independent promotions, allocation may include discounts: [{ amount, method, billIndices }, ...]. Parts must sum to totalDiscount and have disjoint selected scopes. Multiple overlapping discounts are not supported; enter independent scopes or explicitly choose a single aggregate policy. AI does not infer promotion eligibility. Each part is persisted as its own adjustment and explanation.

- Confirmation revalidates split explanation totals and aggregate adjustment amounts. Duplicate candidate retrieval filters out rows that cannot share checksum, identity or receipt totals; large group histories still need indexed fingerprints and pagination.

- GET /:billId on a confirmed bill adds settledAmount and outstandingAmount to each split (from v_outstanding_debts), so screen 18 can show who has paid. Both are null for the payer's own share and for drafts.

### Revising a confirmed bill (DB-04, migration 019)

- POST /:billId/revise with expectedRevision (the confirmed bill's revision) and a client requestId creates a DRAFT
  copy: same receipt, image, assignments and discount choice, previousBillId set and version + 1. Reasons given for
  the old bill's differences are copied to matching new ones as `resolution`. Calling it again while that draft is open
  returns the same draft. Only the plan buyer can revise; it works after purchases are closed, not on cancelled plans.
- The draft goes through the usual PATCH / reconcile / confirm. The confirmed bill stays current (and counted in debts)
  until the revision is confirmed. Its quantities are free for the revision. Discarding the draft keeps the confirmed bill
  and allows a new revision; the shared receipt image is kept.
- Confirming a revision marks the old bill SUPERSEDED and links each member's new share to their old one
  (previousSplitId), so money already received carries over. If someone paid more than their new share, outstanding goes
  negative and the payer owes them the difference; paying it back (transfer or "Đã nhận") writes REFUND settlements.
  A member removed from the bill after paying keeps a zero share so that money is owed back. Payment requests whose
  amount changed expire, and the group and plan chat get a system message (metadata.kind BILL_REVISED).
- GET list hides SUPERSEDED versions; GET by ID still returns them. Each bill has `nextBill` ({ id, status, version } or
  null), so a client can show "Đang sửa" on a confirmed bill with an open draft.

## Split explanation (SP-03)

Every split in a bill response carries `explanation`, built from its stored `details` and the bill's
items and adjustments (`explain.ts`, no money is recalculated):

```json
{
  "lines": [
    {
      "type": "ITEM",
      "billItemId": "…",
      "name": "Mì cay kim chi gà",
      "quantity": 1,
      "unitPrice": "60000",
      "amount": "60000"
    },
    {
      "type": "DISCOUNT",
      "adjustmentId": "…",
      "name": "GIAM 10% MON MI",
      "voucherCode": "GIAM10",
      "adjustmentAmount": "20000",
      "method": "PROPORTIONAL",
      "itemCount": 2,
      "amount": "-6000"
    },
    {
      "type": "FEE",
      "adjustmentId": "…",
      "name": "Receipt fee",
      "voucherCode": null,
      "adjustmentAmount": "6000",
      "method": "EQUAL",
      "itemCount": null,
      "amount": "2000"
    }
  ],
  "total": "56000",
  "matchesShare": true
}
```

Lines are ordered item, discount, fee. Discount amounts are negative. `itemCount` is set only when a
voucher covers some of the bill's items. `total` is the sum of the lines; `matchesShare` says whether it
equals `finalAmount`, which confirmation already guarantees.
