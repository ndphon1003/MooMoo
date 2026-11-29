ALTER TABLE "plans" ADD COLUMN "purchases_closed_at" TIMESTAMPTZ(6), ADD COLUMN "purchase_closure" JSONB;
ALTER TABLE "plans" ADD CONSTRAINT "plans_purchase_closure_check" CHECK (("purchases_closed_at" IS NULL) = ("purchase_closure" IS NULL));
