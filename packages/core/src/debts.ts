import { assertVnd, MoneyError, type Vnd } from './money';
import type { MemberId } from './bill';

/** A bill that has been locked ("chốt"). Only locked bills create debts. */
export interface LockedBill {
  id: string;
  payerId: MemberId;
  shares: { memberId: MemberId; total: Vnd }[];
}

/** A confirmed payment from one member to another. */
export interface Payment {
  /** Unique per real-world transfer. A confirmation sent twice has the same key and counts once. */
  idempotencyKey: string;
  fromId: MemberId;
  toId: MemberId;
  amount: Vnd;
}

export interface Debt {
  fromId: MemberId;
  toId: MemberId;
  amount: Vnd;
}

/**
 * Who still owes whom, across any number of plans.
 * Pairs are netted both ways (A owes B 200k, B owes A 40k → A pays B 160k), payments are counted once
 * per idempotency key, and editing a bill after someone paid keeps what was paid: if they paid too much,
 * the debt simply flips the other way.
 */
export function outstandingDebts(bills: readonly LockedBill[], payments: readonly Payment[]): Debt[] {
  // balance[a][b] > 0 means a owes b that much.
  const balance = new Map<string, Vnd>();
  const key = (a: MemberId, b: MemberId) => `${a}\u0000${b}`;
  const add = (from: MemberId, to: MemberId, amount: Vnd) => {
    if (from === to || amount === 0) return;
    // Store each pair once, in sorted order, as a signed amount.
    const [lo, hi, sign] = from < to ? [from, to, 1] : [to, from, -1];
    balance.set(key(lo, hi), (balance.get(key(lo, hi)) ?? 0) + sign * amount);
  };

  const seenBills = new Set<string>();
  for (const bill of bills) {
    if (seenBills.has(bill.id)) throw new MoneyError(`bill ${bill.id} is listed twice`);
    seenBills.add(bill.id);
    for (const s of bill.shares) {
      assertVnd(s.total, `share of ${s.memberId} in bill ${bill.id}`);
      add(s.memberId, bill.payerId, s.total);
    }
  }

  const seenPayments = new Map<string, Payment>();
  for (const p of payments) {
    assertVnd(p.amount, `payment ${p.idempotencyKey}`);
    if (p.amount <= 0) throw new MoneyError(`payment ${p.idempotencyKey} must be positive`);
    const earlier = seenPayments.get(p.idempotencyKey);
    if (earlier) {
      const same = earlier.fromId === p.fromId && earlier.toId === p.toId && earlier.amount === p.amount;
      if (!same) throw new MoneyError(`payment ${p.idempotencyKey} was sent twice with different details`);
      continue;
    }
    seenPayments.set(p.idempotencyKey, p);
    add(p.toId, p.fromId, p.amount); // paying reduces what `from` owes `to`
  }

  const debts: Debt[] = [];
  for (const [k, amount] of balance) {
    const [lo, hi] = k.split('\u0000') as [MemberId, MemberId];
    if (amount > 0) debts.push({ fromId: lo, toId: hi, amount });
    else if (amount < 0) debts.push({ fromId: hi, toId: lo, amount: -amount });
  }
  return debts.sort((a, b) => a.fromId.localeCompare(b.fromId) || a.toId.localeCompare(b.toId));
}
