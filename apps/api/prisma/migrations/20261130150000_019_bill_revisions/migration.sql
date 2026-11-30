-- Migration 019: revising a confirmed bill (DB-04).
-- A revision is a new bill row (previous_bill_id, version + 1). While it is a draft the old bill stays
-- current, so only a CONFIRMED next version hides it. Splits keep previous_split_id, so money already
-- received carries over. When a member paid more than their new share, outstanding goes negative and
-- the payer owes the difference back; paying that back is recorded as REFUND rows on the same split.

ALTER TABLE "payment_settlements" DROP CONSTRAINT "payment_settlements_type_check";
ALTER TABLE "payment_settlements" ADD CONSTRAINT "payment_settlements_type_check"
  CHECK ("type" IN ('PAYMENT', 'NETTING', 'REFUND', 'REVERSAL'));
-- REFUND rows can be part of a netting batch (a refund cancelled against a debt the other way).
ALTER TABLE "payment_settlements" DROP CONSTRAINT "payment_settlements_netting_check";
ALTER TABLE "payment_settlements" ADD CONSTRAINT "payment_settlements_netting_check"
  CHECK (("type" = 'NETTING' AND "netting_batch_id" IS NOT NULL)
      OR ("type" = 'REFUND')
      OR ("type" IN ('PAYMENT', 'REVERSAL') AND "netting_batch_id" IS NULL));

CREATE OR REPLACE VIEW "v_outstanding_debts" WITH (security_invoker = true) AS
WITH RECURSIVE chain AS (
  SELECT s."id" AS current_split_id, s."id" AS split_id
  FROM "bill_splits" s
  UNION ALL
  SELECT c.current_split_id, p."previous_split_id"
  FROM chain c
  JOIN "bill_splits" p ON p."id" = c.split_id
  WHERE p."previous_split_id" IS NOT NULL
),
settled AS (
  SELECT c.current_split_id,
    SUM(CASE WHEN ps."type" = 'REFUND' THEN -ps."amount" ELSE ps."amount" END)::bigint AS amount
  FROM chain c
  JOIN "payment_settlements" ps ON ps."bill_split_id" = c.split_id
  WHERE ps."type" IN ('PAYMENT', 'NETTING', 'REFUND')
    AND NOT EXISTS (SELECT 1 FROM "payment_settlements" r WHERE r."reversal_of_id" = ps."id")
  GROUP BY c.current_split_id
)
SELECT
  p."group_id",
  b."plan_id",
  b."id" AS bill_id,
  s."id" AS bill_split_id,
  s."member_id" AS payer_member_id,
  b."paid_by_member_id" AS receiver_member_id,
  s."final_amount" AS original_amount,
  COALESCE(st.amount, 0)::bigint AS settled_amount,
  (s."final_amount" - COALESCE(st.amount, 0))::bigint AS outstanding_amount
FROM "bill_splits" s
JOIN "bills" b ON b."id" = s."bill_id"
JOIN "plans" p ON p."id" = b."plan_id"
LEFT JOIN settled st ON st.current_split_id = s."id"
WHERE b."status" = 'CONFIRMED'
  AND NOT EXISTS (SELECT 1 FROM "bills" nb WHERE nb."previous_bill_id" = b."id" AND nb."status" = 'CONFIRMED')
  AND NOT EXISTS (
    SELECT 1 FROM "bill_splits" ns JOIN "bills" nsb ON nsb."id" = ns."bill_id"
    WHERE ns."previous_split_id" = s."id" AND nsb."status" = 'CONFIRMED')
  AND s."member_id" <> b."paid_by_member_id";
