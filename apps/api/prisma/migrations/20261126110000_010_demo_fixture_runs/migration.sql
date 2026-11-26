-- Migration 010: track demo generations without deleting historical financial records.
CREATE TABLE "demo_fixture_runs" (
    "group_id" UUID NOT NULL,
    "active_slot" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(6),
    CONSTRAINT "demo_fixture_runs_pkey" PRIMARY KEY ("group_id")
);

CREATE UNIQUE INDEX "demo_fixture_runs_active_slot_key" ON "demo_fixture_runs"("active_slot");
ALTER TABLE "demo_fixture_runs" ADD CONSTRAINT "demo_fixture_runs_group_id_fkey"
    FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "demo_fixture_runs" ADD CONSTRAINT "demo_fixture_runs_active_check" CHECK (
    ("active_slot" IS NULL AND "archived_at" IS NOT NULL)
    OR ("active_slot" IS NOT NULL AND "active_slot" = 1 AND "archived_at" IS NULL)
);
ALTER TABLE "demo_fixture_runs" ENABLE ROW LEVEL SECURITY;
