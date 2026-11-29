import { describe, expect, it } from 'vitest';
import { audit, blocking, proposeMatches, type ExpectedItem } from './reconcile';
import type { Receipt } from './schema';

const members = new Set(['a', 'b']);
const order: ExpectedItem[] = [
  { id: '1', memberId: 'a', itemName: 'Trà sữa', quantity: 1, remaining: 1, unitPrice: 35000n },
  { id: '2', memberId: 'b', itemName: 'Trà sữa', quantity: 1, remaining: 1, unitPrice: 35000n },
];
const receipt: Receipt = {
  merchantName: null,
  billNumber: null,
  subtotal: 70000,
  totalDiscount: 5000,
  totalFee: 0,
  totalAmount: 65000,
  items: [{ itemName: 'Trà sữa', quantity: 2, unitPrice: 35000, totalAmount: 70000 }],
};
describe('bill reconciliation', () => {
  it('matches full shared quantities without inventing members or prices', () => {
    const matches = proposeMatches(receipt, order, members);
    expect(matches).toHaveLength(2);
    expect(audit(receipt, order, members, matches)).toEqual([]);
  });
  it('does not guess the member for a partial receipt', () => {
    const partial = { ...receipt, items: [{ ...receipt.items[0], quantity: 1, totalAmount: 35000 }] };
    expect(proposeMatches(partial, order, members)).toEqual([]);
  });
  it('does not reuse a quantity already confirmed on another receipt', () => {
    const used = [{ ...order[0], remaining: 0 }, order[1]];
    const matches = proposeMatches(receipt, used, members);
    expect(matches).toEqual([{ billIndex: 0, orderItemId: '2', memberId: 'b', quantity: 1 }]);
    expect(audit(receipt, used, members, matches).some(blocking)).toBe(true);
    expect(() =>
      audit(receipt, used, members, [{ billIndex: 0, orderItemId: '1', memberId: 'a', quantity: 1 }]),
    ).toThrow();
  });
  it('does not trust AI to select one of several members ordering the same item', () => {
    const alias = { ...receipt, items: [{ ...receipt.items[0], itemName: 'Milk tea', quantity: 1 }] };
    expect(proposeMatches(alias, order, members, [{ billIndex: 0, orderItemIds: ['1'] }])).toEqual([]);
  });
  it('rejects out-of-scope AI references and wrong-member assignments', () => {
    expect(() =>
      proposeMatches(receipt, order, members, [{ billIndex: 0, orderItemIds: ['unknown'] }]),
    ).toThrow();
    expect(() =>
      audit(receipt, order, members, [{ billIndex: 0, orderItemId: '1', memberId: 'b', quantity: 1 }]),
    ).toThrow();
  });
  it('blocks incorrect receipt arithmetic', () => {
    const incorrect = { ...receipt, totalAmount: 65001 };
    expect(audit(incorrect, order, members, proposeMatches(incorrect, order, members))).toEqual([
      { type: 'TOTAL', billIndex: null, orderItemId: null, expectedValue: '65000', actualValue: '65001' },
    ]);
  });
  it('flags price differences and unrecognized receipt items for explicit review', () => {
    const changed = {
      ...receipt,
      subtotal: 80000,
      totalAmount: 75000,
      items: [{ ...receipt.items[0], unitPrice: 40000, totalAmount: 80000 }],
    };
    expect(audit(changed, order, members, proposeMatches(changed, order, members)).map((d) => d.type)).toEqual([
      'PRICE',
      'PRICE',
    ]);
    const alias = { ...receipt, items: [{ ...receipt.items[0], itemName: 'Milk tea' }] };
    const matches = proposeMatches(alias, order, members, [{ billIndex: 0, orderItemIds: ['1', '2'] }]);
    expect(audit(alias, order, members, matches).map((d) => d.type)).toEqual(['ITEM', 'ITEM']);
  });
});
