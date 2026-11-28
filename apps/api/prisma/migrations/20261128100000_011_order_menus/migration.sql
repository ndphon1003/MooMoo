-- Migration 011: one order version uses every ready menu in its plan.
-- Backfill before removing the old single-menu column; never rewrite order items or bills.
BEGIN;

-- Fail closed if an existing order or its selected item points outside its plan.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "orders" o JOIN "menus" m ON m.id = o.menu_id
    WHERE o.plan_id <> m.plan_id
  ) OR EXISTS (
    SELECT 1 FROM "order_items" i JOIN "orders" o ON o.id = i.order_id
    JOIN "menu_items" mi ON mi.id = i.menu_item_id JOIN "menus" m ON m.id = mi.menu_id
    WHERE o.plan_id <> m.plan_id
  ) THEN
    RAISE EXCEPTION 'Existing order/menu plan mismatch; repair before migration 011';
  END IF;
END $$;

CREATE TABLE "order_menus" (
    "order_id" UUID NOT NULL,
    "menu_id" UUID NOT NULL,
    CONSTRAINT "order_menus_pkey" PRIMARY KEY ("order_id", "menu_id")
);

CREATE INDEX "order_menus_menu_id_idx" ON "order_menus"("menu_id");

ALTER TABLE "order_menus" ADD CONSTRAINT "order_menus_order_id_fkey"
    FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_menus" ADD CONSTRAINT "order_menus_menu_id_fkey"
    FOREIGN KEY ("menu_id") REFERENCES "menus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Keep the original menu and any additional same-plan menus referenced by existing order items.
INSERT INTO "order_menus" ("order_id", "menu_id")
SELECT id, menu_id FROM "orders"
UNION
SELECT i.order_id, mi.menu_id FROM "order_items" i JOIN "menu_items" mi ON mi.id = i.menu_item_id;

ALTER TABLE "order_menus" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "orders" DROP CONSTRAINT "orders_menu_id_fkey";
DROP INDEX "orders_menu_id_idx";
ALTER TABLE "orders" DROP COLUMN "menu_id";

COMMIT;
