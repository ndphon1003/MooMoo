-- Additive change: retain prior orders and their original full-history semantics.
ALTER TABLE "orders" ADD COLUMN "history_start_message_id" UUID;
CREATE INDEX "orders_history_start_message_id_idx" ON "orders"("history_start_message_id");
ALTER TABLE "orders" ADD CONSTRAINT "orders_history_start_message_id_fkey"
    FOREIGN KEY ("history_start_message_id") REFERENCES "plan_messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_ambiguities" ADD COLUMN "request_details" JSONB;
