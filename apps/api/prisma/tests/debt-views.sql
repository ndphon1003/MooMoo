-- Smoke test for the debt views (migration 008). Runs in a transaction and rolls back.
-- CI: psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/tests/debt-views.sql
--
-- A pays bill 1 (300k): A, B, C 100k each. B pays 40k, then a 10k payment is reversed.
-- B pays bill 2 (60k): A and B 30k each.
-- Bill 1 is then revised (B's share 100k -> 90k); the 40k B paid carries over.
-- Expected: outstanding B->A 50k, C->A 100k, A->B 30k; net B->A 20k, C->A 100k.
BEGIN;

INSERT INTO users (id, display_name, phone_number, password_hash) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'A', '+84000000001', 'x'),
  ('00000000-0000-0000-0000-0000000000b1', 'B', '+84000000002', 'x'),
  ('00000000-0000-0000-0000-0000000000c1', 'C', '+84000000003', 'x');
INSERT INTO groups (id, name, created_by) VALUES
  ('00000000-0000-0000-0000-00000000000f', 'G', '00000000-0000-0000-0000-0000000000a1');
INSERT INTO group_members (id, group_id, user_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-00000000000f', '00000000-0000-0000-0000-0000000000a1', 'OWNER'),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-00000000000f', '00000000-0000-0000-0000-0000000000b1', 'MEMBER'),
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-00000000000f', '00000000-0000-0000-0000-0000000000c1', 'MEMBER');
INSERT INTO plans (id, group_id, created_by_member_id, buyer_member_id, title) VALUES
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000f', '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a2', 'Trà sữa');
INSERT INTO menus (id, plan_id, uploaded_by_member_id, source_type) VALUES
  ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a2', 'SAMPLE');
INSERT INTO orders (id, plan_id, version) VALUES
  ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 1);
INSERT INTO order_menus (order_id, menu_id) VALUES
  ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002');

INSERT INTO bills (id, plan_id, order_id, paid_by_member_id, source_type, status, total_amount, confirmed_by_member_id, confirmed_at) VALUES
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a2', 'MANUAL', 'CONFIRMED', 300000, '00000000-0000-0000-0000-0000000000a2', now()),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000b2', 'MANUAL', 'CONFIRMED', 60000, '00000000-0000-0000-0000-0000000000b2', now());
INSERT INTO bill_splits (id, bill_id, member_id, item_amount, final_amount) VALUES
  ('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000a2', 100000, 100000),
  ('00000000-0000-0000-0000-0000000001b1', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000b2', 100000, 100000),
  ('00000000-0000-0000-0000-0000000001c1', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000c2', 100000, 100000),
  ('00000000-0000-0000-0000-0000000002a1', '00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000a2', 30000, 30000),
  ('00000000-0000-0000-0000-0000000002b1', '00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000b2', 30000, 30000);

INSERT INTO payment_settlements (id, bill_split_id, type, amount, idempotency_key, created_by_member_id) VALUES
  ('00000000-0000-0000-0000-000000000501', '00000000-0000-0000-0000-0000000001b1', 'PAYMENT', 40000, 'k1', '00000000-0000-0000-0000-0000000000a2'),
  ('00000000-0000-0000-0000-000000000502', '00000000-0000-0000-0000-0000000001b1', 'PAYMENT', 10000, 'k2', '00000000-0000-0000-0000-0000000000a2');
INSERT INTO payment_settlements (bill_split_id, type, amount, reversal_of_id, idempotency_key, created_by_member_id) VALUES
  ('00000000-0000-0000-0000-0000000001b1', 'REVERSAL', 10000, '00000000-0000-0000-0000-000000000502', 'k3', '00000000-0000-0000-0000-0000000000a2');

-- Revise bill 1: B's share drops to 90k. A's and C's splits carry over unchanged.
UPDATE bills SET status = 'SUPERSEDED' WHERE id = '00000000-0000-0000-0000-0000000000e1';
INSERT INTO bills (id, plan_id, order_id, paid_by_member_id, source_type, status, version, previous_bill_id, total_amount, confirmed_by_member_id, confirmed_at) VALUES
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a2', 'MANUAL', 'CONFIRMED', 2, '00000000-0000-0000-0000-0000000000e1', 290000, '00000000-0000-0000-0000-0000000000a2', now());
INSERT INTO bill_splits (bill_id, member_id, previous_split_id, item_amount, final_amount) VALUES
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000001a1', 100000, 100000),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000001b1', 90000, 90000),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000001c1', 100000, 100000);

DO $$
DECLARE got text;
BEGIN
  SELECT string_agg(concat(right(payer_member_id::text, 2), '>', right(receiver_member_id::text, 2), '=', outstanding_amount), ' ' ORDER BY payer_member_id, receiver_member_id)
    INTO got FROM v_outstanding_debts;
  IF got IS DISTINCT FROM 'a2>b2=30000 b2>a2=50000 c2>a2=100000' THEN
    RAISE EXCEPTION 'v_outstanding_debts: got %', got;
  END IF;

  SELECT string_agg(concat(right(payer_member_id::text, 2), '>', right(receiver_member_id::text, 2), '=', net_amount), ' ' ORDER BY payer_member_id)
    INTO got FROM v_net_debts;
  IF got IS DISTINCT FROM 'b2>a2=20000 c2>a2=100000' THEN
    RAISE EXCEPTION 'v_net_debts: got %', got;
  END IF;

  SELECT string_agg(concat(right(member_id::text, 2), ':', receivable_amount, '/', payable_amount), ' ' ORDER BY member_id)
    INTO got FROM v_user_balances;
  IF got IS DISTINCT FROM 'a2:120000/0 b2:0/20000 c2:0/100000' THEN
    RAISE EXCEPTION 'v_user_balances: got %', got;
  END IF;
  RAISE NOTICE 'debt views OK';
END $$;

-- Migration 019. A draft revision (bill 4) must not hide bill 3, which is still current.
INSERT INTO bills (id, plan_id, order_id, paid_by_member_id, source_type, status, version, previous_bill_id, total_amount) VALUES
  ('00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a2', 'MANUAL', 'DRAFT', 3, '00000000-0000-0000-0000-0000000000e3', 250000);
-- C pays the full 100k on bill 3.
INSERT INTO payment_settlements (bill_split_id, type, amount, idempotency_key, created_by_member_id)
  SELECT id, 'PAYMENT', 100000, 'k4', '00000000-0000-0000-0000-0000000000a2' FROM bill_splits
  WHERE bill_id = '00000000-0000-0000-0000-0000000000e3' AND member_id = '00000000-0000-0000-0000-0000000000c2';

DO $$
DECLARE got text;
BEGIN
  SELECT string_agg(concat(right(payer_member_id::text, 2), '>', right(receiver_member_id::text, 2), '=', outstanding_amount), ' ' ORDER BY payer_member_id, receiver_member_id)
    INTO got FROM v_outstanding_debts;
  IF got IS DISTINCT FROM 'a2>b2=30000 b2>a2=50000 c2>a2=0' THEN
    RAISE EXCEPTION 'draft revision: got %', got;
  END IF;
END $$;

-- Confirm bill 4: C's share drops to 60k, so A owes C 40k back. B's share stays 90k.
UPDATE bills SET status = 'SUPERSEDED' WHERE id = '00000000-0000-0000-0000-0000000000e3';
UPDATE bills SET status = 'CONFIRMED', confirmed_at = now(), confirmed_by_member_id = '00000000-0000-0000-0000-0000000000a2' WHERE id = '00000000-0000-0000-0000-0000000000e4';
INSERT INTO bill_splits (id, bill_id, member_id, previous_split_id, item_amount, final_amount)
  SELECT CASE member_id WHEN '00000000-0000-0000-0000-0000000000c2' THEN '00000000-0000-0000-0000-0000000004c1'::uuid ELSE gen_random_uuid() END,
    '00000000-0000-0000-0000-0000000000e4', member_id, id,
    CASE member_id WHEN '00000000-0000-0000-0000-0000000000c2' THEN 60000 ELSE final_amount END,
    CASE member_id WHEN '00000000-0000-0000-0000-0000000000c2' THEN 60000 ELSE final_amount END
  FROM bill_splits WHERE bill_id = '00000000-0000-0000-0000-0000000000e3';

DO $$
DECLARE got text;
BEGIN
  SELECT string_agg(concat(right(payer_member_id::text, 2), '>', right(receiver_member_id::text, 2), '=', outstanding_amount), ' ' ORDER BY payer_member_id, receiver_member_id)
    INTO got FROM v_outstanding_debts;
  IF got IS DISTINCT FROM 'a2>b2=30000 b2>a2=50000 c2>a2=-40000' THEN
    RAISE EXCEPTION 'overpaid revision: got %', got;
  END IF;
  SELECT string_agg(concat(right(payer_member_id::text, 2), '>', right(receiver_member_id::text, 2), '=', net_amount), ' ' ORDER BY payer_member_id, receiver_member_id)
    INTO got FROM v_net_debts;
  IF got IS DISTINCT FROM 'a2>c2=40000 b2>a2=20000' THEN
    RAISE EXCEPTION 'overpaid net: got %', got;
  END IF;
END $$;

-- A pays C back: a REFUND row on C's split brings it to zero.
INSERT INTO payment_settlements (bill_split_id, type, amount, idempotency_key, created_by_member_id) VALUES
  ('00000000-0000-0000-0000-0000000004c1', 'REFUND', 40000, 'k5', '00000000-0000-0000-0000-0000000000a2');

DO $$
DECLARE got text;
BEGIN
  SELECT string_agg(concat(right(payer_member_id::text, 2), '>', right(receiver_member_id::text, 2), '=', net_amount), ' ' ORDER BY payer_member_id, receiver_member_id)
    INTO got FROM v_net_debts;
  IF got IS DISTINCT FROM 'b2>a2=20000' THEN
    RAISE EXCEPTION 'after refund: got %', got;
  END IF;
  RAISE NOTICE 'bill revision views OK';
END $$;

ROLLBACK;
