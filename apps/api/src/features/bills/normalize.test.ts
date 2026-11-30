import { describe, expect, it } from 'vitest';
import { completeReceipt } from './complete-receipt';
import { normalizeReceiptOutput, normalizeSuggestions, purchaseTimeText } from './normalize';
import { aiReceiptSchema } from './schema';

const read = (raw: unknown) => completeReceipt(aiReceiptSchema.parse(normalizeReceiptOutput(raw)));

describe('bill AI output repair', () => {
  it('reads the Highlands receipt when fields are omitted, strings or extra', () => {
    const receipt = read({
      merchantName: '',
      billNumber: 'HC01091376',
      purchasedAt: '24/01/2025 14:37',
      totalDiscount: '-20.000đ',
      totalAmount: '158.000đ',
      cashier: 'not stored',
      items: [
        { itemName: 'Phin Di Hạnh Nhân - Nhỏ', quantity: '1', unitPrice: '45.000đ' },
        { itemName: 'Phin Di Hạnh Nhân - Vừa', unitPrice: 49000, totalAmount: '49,000' },
        { itemName: 'Pate', quantity: 1, totalAmount: 19000 },
        { itemName: 'Freeze Trà Xanh - Vừa', quantity: 1, unitPrice: 65000, totalAmount: 65000, note: 'x' },
      ],
    });
    expect(receipt).toEqual({
      merchantName: null,
      billNumber: 'HC01091376',
      purchasedAt: '2025-01-24T14:37:00+07:00',
      subtotal: 178000,
      totalDiscount: 20000,
      totalFee: 0,
      totalAmount: 158000,
      items: [
        { itemName: 'Phin Di Hạnh Nhân - Nhỏ', quantity: 1, unitPrice: 45000, totalAmount: 45000 },
        { itemName: 'Phin Di Hạnh Nhân - Vừa', quantity: 1, unitPrice: 49000, totalAmount: 49000 },
        { itemName: 'Pate', quantity: 1, unitPrice: 19000, totalAmount: 19000 },
        { itemName: 'Freeze Trà Xanh - Vừa', quantity: 1, unitPrice: 65000, totalAmount: 65000 },
      ],
    });
  });

  it('keeps a date without a time empty instead of making up a time', () => {
    expect(purchaseTimeText('24/01/2025')).toBeNull();
    expect(purchaseTimeText('2025-01-24')).toBeNull();
    expect(purchaseTimeText('14:37 24/01/2025')).toBe('2025-01-24T14:37:00');
    expect(purchaseTimeText('2025-01-24 14:37:05')).toBe('2025-01-24T14:37:05');
  });

  it('does not guess when both discount and fee are missing', () => {
    expect(() =>
      read({
        subtotal: 178000,
        totalAmount: 158000,
        items: [{ itemName: 'Pate', quantity: 1, unitPrice: 178000 }],
      }),
    ).toThrow(/totalDiscount|totalFee/);
  });

  it('parses string bill indexes and drops suggestions with no order items', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(
      normalizeSuggestions({
        suggestions: [
          { billIndex: '0', orderItemIds: [id], why: 'extra' },
          { billIndex: 1, orderItemIds: [] },
          { billIndex: 2 },
        ],
      }),
    ).toEqual({ suggestions: [{ billIndex: 0, orderItemIds: [id] }] });
  });
});
