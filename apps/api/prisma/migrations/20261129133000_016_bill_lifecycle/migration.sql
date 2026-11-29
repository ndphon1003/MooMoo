ALTER TABLE "bills" DROP CONSTRAINT "bills_status_check";
ALTER TABLE "bills" ADD CONSTRAINT "bills_status_check" CHECK ("status" IN ('DRAFT', 'CONFIRMED', 'SUPERSEDED', 'DISCARDED'));
ALTER TABLE "bills" ADD COLUMN "creation_hash" TEXT, ADD COLUMN "reconcile_started_at" TIMESTAMPTZ(6), ADD COLUMN "duplicate_review" JSONB;
ALTER TABLE "bill_discrepancies" ADD COLUMN "unpurchased_quantity" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "bill_discrepancies" ADD CONSTRAINT "bill_discrepancies_unpurchased_check" CHECK (
  "unpurchased_quantity" >= 0 AND ("unpurchased_quantity" = 0 OR ("type" = 'QUANTITY' AND "status" = 'RESOLVED' AND "order_item_id" IS NOT NULL AND "bill_item_id" IS NULL))
);
CREATE TABLE "bill_ai_attempts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "bill_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "bill_ai_attempts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "bill_ai_attempts_bill_id_fkey" FOREIGN KEY ("bill_id") REFERENCES "bills"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "bill_ai_attempts_bill_id_created_at_idx" ON "bill_ai_attempts"("bill_id", "created_at");
ALTER TABLE "bill_ai_attempts" ENABLE ROW LEVEL SECURITY;
