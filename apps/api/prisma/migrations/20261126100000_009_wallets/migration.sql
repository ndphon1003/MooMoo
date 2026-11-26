-- Migration 009: one simulated wallet for every user.
BEGIN;

-- Prevent concurrent user inserts between backfill and trigger installation.
LOCK TABLE "public"."users" IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE "public"."wallets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "phone_number" VARCHAR(20) NOT NULL,
    "balance" BIGINT NOT NULL DEFAULT 0,
    "mode" TEXT NOT NULL DEFAULT 'SIMULATED',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wallets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "wallets_balance_check" CHECK ("balance" >= 0),
    CONSTRAINT "wallets_mode_check" CHECK ("mode" = 'SIMULATED'),
    CONSTRAINT "wallets_status_check" CHECK ("status" IN ('ACTIVE', 'INACTIVE'))
);

CREATE UNIQUE INDEX "wallets_user_id_key" ON "public"."wallets"("user_id");
CREATE UNIQUE INDEX "wallets_phone_number_key" ON "public"."wallets"("phone_number");
ALTER TABLE "public"."wallets" ADD CONSTRAINT "wallets_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "public"."wallets" ENABLE ROW LEVEL SECURITY;

-- Existing users receive a zero-balance wallet.
INSERT INTO "public"."wallets" ("user_id", "phone_number")
SELECT "id", "phone_number" FROM "public"."users";

-- Provision in the same transaction as the user insert, including raw SQL and seeds.
CREATE FUNCTION "public"."provision_user_wallet"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    INSERT INTO "public"."wallets" ("user_id", "phone_number")
    VALUES (NEW."id", NEW."phone_number");
    RETURN NEW;
END;
$$;

CREATE TRIGGER "users_provision_wallet"
AFTER INSERT ON "public"."users"
FOR EACH ROW EXECUTE FUNCTION "public"."provision_user_wallet"();

-- Keep the mock wallet identifier aligned with the user's phone number.
CREATE FUNCTION "public"."sync_user_wallet_phone"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    UPDATE "public"."wallets"
    SET "phone_number" = NEW."phone_number", "updated_at" = CURRENT_TIMESTAMP
    WHERE "user_id" = NEW."id";
    RETURN NEW;
END;
$$;

CREATE TRIGGER "users_sync_wallet_phone"
AFTER UPDATE OF "phone_number" ON "public"."users"
FOR EACH ROW WHEN (OLD."phone_number" IS DISTINCT FROM NEW."phone_number")
EXECUTE FUNCTION "public"."sync_user_wallet_phone"();

-- Prevent independent wallet deletion or ownership reassignment.
CREATE FUNCTION "public"."protect_user_wallet"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Cannot delete a user wallet independently' USING ERRCODE = '23514';
    END IF;
    IF NEW."user_id" IS DISTINCT FROM OLD."user_id" THEN
        RAISE EXCEPTION 'Cannot reassign a user wallet' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "wallets_protect_owner"
BEFORE DELETE OR UPDATE OF "user_id" ON "public"."wallets"
FOR EACH ROW EXECUTE FUNCTION "public"."protect_user_wallet"();

COMMIT;
