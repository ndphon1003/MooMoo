-- Wallet provisioning smoke test. All data is rolled back.
BEGIN;

DO $$
DECLARE
    uid uuid;
    wallet_count integer;
BEGIN
    IF EXISTS (SELECT 1 FROM users u LEFT JOIN wallets w ON w.user_id = u.id WHERE w.id IS NULL) THEN
        RAISE EXCEPTION 'Existing user is missing a wallet';
    END IF;

    INSERT INTO users (display_name, phone_number, password_hash)
    VALUES ('Wallet test', '+84999000001', 'test-only') RETURNING id INTO uid;

    SELECT count(*) INTO wallet_count FROM wallets
    WHERE user_id = uid AND phone_number = '+84999000001'
      AND balance = 0 AND mode = 'SIMULATED' AND status = 'ACTIVE';
    IF wallet_count <> 1 THEN RAISE EXCEPTION 'Wallet provisioning failed'; END IF;

    BEGIN
        INSERT INTO wallets (user_id, phone_number) VALUES (uid, '+84999000002');
        RAISE EXCEPTION 'Duplicate wallet was accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;

    BEGIN
        UPDATE wallets SET balance = -1 WHERE user_id = uid;
        RAISE EXCEPTION 'Negative balance was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    UPDATE users SET phone_number = '+84999000003' WHERE id = uid;
    IF NOT EXISTS (SELECT 1 FROM wallets WHERE user_id = uid AND phone_number = '+84999000003') THEN
        RAISE EXCEPTION 'Wallet phone was not synchronized';
    END IF;

    BEGIN
        DELETE FROM wallets WHERE user_id = uid;
        RAISE EXCEPTION 'Wallet deletion was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'wallets' AND rowsecurity) THEN
        RAISE EXCEPTION 'Wallet RLS is disabled';
    END IF;
END $$;

ROLLBACK;
