# AI Bill Management (BL-01–08)

Backend-only implementation. All endpoints require a bearer token and active group membership;
only the active plan buyer may mutate receipts. A confirmed order in the same plan is required.
The existing bill schema and migration 006 are reused.

| Method | Path (relative to /api/plans/:planId/bills) | Purpose                                                               |
| ------ | ------------------------------------------- | --------------------------------------------------------------------- |
| POST   | /image?orderId=UUID&requestId=UUID          | Upload one multipart file named image (JPEG, PNG or WebP, max 3.5 MB) |
| POST   | /:billId/extract                            | Read uploaded receipt via Bedrock                                     |
| POST   | /                                           | Enter receipt manually                                                |
| POST   | /:billId/reconcile                          | AI-assisted candidate matching                                        |
| PATCH  | /:billId                                    | Replace draft receipt and member assignments                          |
| POST   | /:billId/confirm                            | Review and confirm                                                    |
| GET    | /                                           | List plan receipts                                                    |
| GET    | /:billId                                    | Receipt details                                                       |
| GET    | /:billId/image                              | Authorized original image                                             |

Use a client-generated UUID requestId for each new receipt. A repeated image upload with the same
request ID and bytes is safe; if a manual creation times out, retrieve it by request ID before retrying.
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
before discount; discount and fee allocation belongs to module 07. The API preserves the original
image and allows manual correction if extraction fails.

After intake, exact-name matching is deterministic. The optional reconciliation endpoint accepts
expectedRevision and uses Nova 2 Lite to propose candidate order IDs. It replaces draft matches;
do it before manual review. AI never calculates payable amounts or selects a member for an ambiguous
partial line. For review, PATCH accepts expectedRevision, receipt and matches (each entry includes
billIndex, orderItemId or null for an extra item, memberId and quantity). Bill indices are zero-based
in the returned items array. The backend recalculates all differences and gross allocated amounts.
Confirm accepts expectedRevision, reviewed: true and resolutions (each entry includes discrepancyId
and a reason). Arithmetic errors and unassigned quantities must be corrected, not acknowledged.
Missing order quantities can be acknowledged as not present on this receipt because a plan may
contain multiple receipts. Other confirmed receipts' quantities cannot be reused. Concurrent
confirmation uses serializable transactions; a stale draft must be reviewed again.

Confirmed bills are immutable in this implementation. Historical receipts and source images are
readable, but post-confirmation correction/revision, split generation, voucher allocation, payment
and Mobile integration are not implemented here. AI_PROVIDER=mock returns a fixed development
receipt, not OCR; production requires the real provider.
