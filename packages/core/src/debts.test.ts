import { describe, expect, it } from 'vitest';
import { outstandingDebts, type LockedBill } from './index';

const bill = (id: string, payerId: string, shares: Record<string, number>): LockedBill => ({
  id,
  payerId,
  shares: Object.entries(shares).map(([memberId, total]) => ({ memberId, total })),
});

describe('outstandingDebts', () => {
  it('adds up debts across plans: Vũ owes Phôn 80k + 30k = 110k', () => {
    const bills = [bill('trua', 'phon', { vu: 80_000, phon: 50_000 }), bill('tra', 'phon', { vu: 30_000 })];
    expect(outstandingDebts(bills, [])).toEqual([{ fromId: 'vu', toId: 'phon', amount: 110_000 }]);
  });

  it('confirming 80k leaves 30k', () => {
    const bills = [bill('trua', 'phon', { vu: 80_000 }), bill('tra', 'phon', { vu: 30_000 })];
    const payments = [{ idempotencyKey: 'p1', fromId: 'vu', toId: 'phon', amount: 80_000 }];
    expect(outstandingDebts(bills, payments)).toEqual([{ fromId: 'vu', toId: 'phon', amount: 30_000 }]);
  });

  it('nets both directions: A owes B 200k, B owes A 40k → A pays B 160k', () => {
    const bills = [bill('1', 'b', { a: 200_000 }), bill('2', 'a', { b: 40_000 })];
    expect(outstandingDebts(bills, [])).toEqual([{ fromId: 'a', toId: 'b', amount: 160_000 }]);
  });

  it('counts a confirmation sent twice only once', () => {
    const bills = [bill('1', 'b', { a: 100_000 })];
    const p = { idempotencyKey: 'same', fromId: 'a', toId: 'b', amount: 60_000 };
    expect(outstandingDebts(bills, [p, { ...p }])).toEqual([{ fromId: 'a', toId: 'b', amount: 40_000 }]);
  });

  it('rejects a reused payment key with different details', () => {
    const bills = [bill('1', 'b', { a: 100_000 })];
    expect(() =>
      outstandingDebts(bills, [
        { idempotencyKey: 'k', fromId: 'a', toId: 'b', amount: 60_000 },
        { idempotencyKey: 'k', fromId: 'a', toId: 'b', amount: 70_000 },
      ]),
    ).toThrow(/different details/);
  });

  it('keeps what was paid when a locked bill is edited down: the payer now owes the refund', () => {
    const payments = [{ idempotencyKey: 'p1', fromId: 'a', toId: 'b', amount: 100_000 }];
    const edited = [bill('1', 'b', { a: 70_000 })];
    expect(outstandingDebts(edited, payments)).toEqual([{ fromId: 'b', toId: 'a', amount: 30_000 }]);
  });

  it('ignores the payer’s own share and settled pairs', () => {
    const bills = [bill('1', 'b', { a: 50_000, b: 50_000 })];
    const payments = [{ idempotencyKey: 'p', fromId: 'a', toId: 'b', amount: 50_000 }];
    expect(outstandingDebts(bills, payments)).toEqual([]);
  });
});
