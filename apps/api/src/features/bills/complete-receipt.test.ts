import { describe, expect, it } from 'vitest';
import { completeReceipt } from './complete-receipt';
import type { AiReceipt } from './schema';

const base: AiReceipt = {
  merchantName: 'Quán',
  billNumber: null,
  subtotal: 30000,
  totalDiscount: 0,
  totalFee: 0,
  totalAmount: 30000,
  items: [{ itemName: 'Bánh flan', quantity: 2, unitPrice: 15000, totalAmount: 30000 }],
};

describe('completeReceipt purchase time', () => {
  it('keeps a time that already has a zone', () => {
    expect(completeReceipt({ ...base, purchasedAt: '2026-11-30T08:20:00Z' }).purchasedAt).toBe(
      '2026-11-30T08:20:00Z',
    );
  });

  it('reads a printed time without a zone as Vietnam time', () => {
    expect(completeReceipt({ ...base, purchasedAt: '2026-11-30T15:20:00' }).purchasedAt).toBe(
      '2026-11-30T15:20:00+07:00',
    );
    expect(completeReceipt({ ...base, purchasedAt: '2026-11-30T15:20' }).purchasedAt).toBe(
      '2026-11-30T15:20:00+07:00',
    );
  });

  it('drops an unreadable time instead of rejecting the bill', () => {
    expect(completeReceipt({ ...base, purchasedAt: '30/11/2026 15:20' }).purchasedAt).toBeNull();
  });

  it('leaves a missing time missing', () => {
    expect(completeReceipt({ ...base, purchasedAt: null }).purchasedAt).toBeNull();
    expect(completeReceipt(base).purchasedAt).toBeUndefined();
  });
});
