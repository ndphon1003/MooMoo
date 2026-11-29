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
    expect(() => proposeMatches(receipt, order, members, [{ billIndex: 0, orderItemIds: ['unknown'] }])).toThrow();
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

describe('Highlands receipt variants', () => {
  const variants: ExpectedItem[] = [
    {
      id: 'small',
      memberId: 'a',
      itemName: 'Phin Di Hạnh Nhân',
      menuItemId: 'phin',
      selectedOptions: [{ optionType: 'SIZE', name: 'Nhỏ' }],
      quantity: 1,
      remaining: 1,
      unitPrice: 45000n,
    },
    {
      id: 'medium',
      memberId: 'b',
      itemName: 'Phin Di Hạnh Nhân',
      menuItemId: 'phin',
      selectedOptions: [{ optionType: 'SIZE', name: 'Vừa' }],
      quantity: 1,
      remaining: 1,
      unitPrice: 49000n,
    },
    { id: 'pate', memberId: 'b', itemName: 'Pate', quantity: 1, remaining: 1, unitPrice: 19000n },
    {
      id: 'freeze',
      memberId: 'a',
      itemName: 'Freeze Trà Xanh',
      selectedOptions: [{ optionType: 'SIZE', name: 'Vừa' }],
      quantity: 1,
      remaining: 1,
      unitPrice: 65000n,
    },
  ];
  const highlands: Receipt = {
    merchantName: 'HIGHLANDS COFFEE',
    billNumber: '001',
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
  };

  it('matches all four lines with a voucher and no artificial discrepancies', () => {
    const matches = proposeMatches(highlands, variants, members);
    expect(matches.map((match) => match.orderItemId)).toEqual(['small', 'medium', 'pate', 'freeze']);
    expect(audit(highlands, variants, members, matches)).toEqual([]);
  });

  it('recognizes an explicit size alias even with a price change', () => {
    const changed = {
      ...highlands,
      subtotal: 179000,
      totalAmount: 159000,
      items: [
        { ...highlands.items[0], itemName: 'Phin Di Hạnh Nhân (Size S)', unitPrice: 46000, totalAmount: 46000 },
        ...highlands.items.slice(1),
      ],
    };
    const matches = proposeMatches(changed, variants, members, [{ billIndex: 0, orderItemIds: ['medium'] }]);
    expect(matches[0].orderItemId).toBe('small');
    expect(audit(changed, variants, members, matches).map((difference) => difference.type)).toEqual(['PRICE']);
  });

  it('never uses a model hint to guess an omitted size', () => {
    const ambiguous = {
      ...highlands,
      items: [{ ...highlands.items[0], itemName: 'Phin Di Hạnh Nhân' }],
    };
    expect(
      proposeMatches(ambiguous, variants, members, [{ billIndex: 0, orderItemIds: ['small'] }]),
    ).toEqual([]);
  });

  it('does not use a different size after a matching variant is exhausted', () => {
    const used = variants.map((item) => (item.id === 'small' ? { ...item, remaining: 0 } : item));
    expect(
      proposeMatches({ ...highlands, items: [highlands.items[0]] }, used, members, [
        { billIndex: 0, orderItemIds: ['medium'] },
      ]),
    ).toEqual([]);
  });

  it('expands a semantic alias across equivalent members, not other sizes', () => {
    const shared = [...variants, { ...variants[0], id: 'another-small', memberId: 'b' }];
    const alias = { ...highlands, items: [{ ...highlands.items[0], itemName: 'Almond coffee - S' }] };
    expect(proposeMatches(alias, shared, members, [{ billIndex: 0, orderItemIds: ['small'] }])).toEqual([]);
    alias.items[0].quantity = 2;
    const matches = proposeMatches(alias, shared, members, [{ billIndex: 0, orderItemIds: ['small'] }]);
    expect(matches.map((match) => match.orderItemId)).toEqual(['small', 'another-small']);
  });
});
