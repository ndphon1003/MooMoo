import { describe, expect, it } from 'vitest';
import { audit, blocking, mockSuggestions, proposeMatches, type ExpectedItem } from './reconcile';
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
    const matches = proposeMatches(receipt, order, members, mockSuggestions(receipt, order));
    expect(matches).toHaveLength(2);
    expect(audit(receipt, order, members, matches)).toEqual([]);
  });
  it('matches identical repeated lines only when discount eligibility is identical', () => {
    const line = { ...receipt.items[0], quantity: 1, totalAmount: 35000 };
    const repeated = { ...receipt, items: [line, line] };
    const hints = mockSuggestions(repeated, order);
    expect(proposeMatches(repeated, order, members, hints)).toHaveLength(2);
    expect(
      proposeMatches(repeated, order, members, hints, { method: 'PROPORTIONAL', billIndices: [0] }),
    ).toEqual([]);
  });
  it('does not guess the member for a partial receipt', () => {
    const partial = { ...receipt, items: [{ ...receipt.items[0], quantity: 1, totalAmount: 35000 }] };
    expect(proposeMatches(partial, order, members, mockSuggestions(partial, order))).toEqual([]);
  });
  it('does not reuse a quantity already confirmed on another receipt', () => {
    const used = [{ ...order[0], remaining: 0 }, order[1]];
    const matches = proposeMatches(receipt, used, members, mockSuggestions(receipt, used));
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
    const suggestions = [{ billIndex: 0, orderItemIds: ['unknown'] }];
    expect(() => proposeMatches(receipt, order, members, suggestions)).toThrow();
    expect(() =>
      audit(receipt, order, members, [{ billIndex: 0, orderItemId: '1', memberId: 'b', quantity: 1 }]),
    ).toThrow();
  });
  it('blocks incorrect receipt arithmetic', () => {
    const incorrect = { ...receipt, totalAmount: 65001 };
    const matches = proposeMatches(incorrect, order, members, mockSuggestions(incorrect, order));
    expect(audit(incorrect, order, members, matches)).toEqual([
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
    const changedMatches = proposeMatches(changed, order, members, mockSuggestions(changed, order));
    expect(audit(changed, order, members, changedMatches).map((d) => d.type)).toEqual(['PRICE', 'PRICE']);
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
    const matches = proposeMatches(highlands, variants, members, mockSuggestions(highlands, variants));
    expect(matches.map((match) => match.orderItemId)).toEqual(['small', 'medium', 'pate', 'freeze']);
    expect(audit(highlands, variants, members, matches)).toEqual([]);
  });

  it('matches sizes stored with a cup volume ("Vừa 16oz") against a bill that prints "Vừa"', () => {
    const withVolume = variants.map((item) =>
      item.selectedOptions
        ? {
            ...item,
            itemName: item.itemName.replace('Phin Di', 'PhinDi'),
            selectedOptions: [{ optionType: 'SIZE', name: item.id === 'small' ? 'Nhỏ 10oz' : 'Vừa 16oz' }],
          }
        : item,
    );
    const hints = [
      { billIndex: 0, orderItemIds: ['small'] },
      { billIndex: 1, orderItemIds: ['medium'] },
      { billIndex: 2, orderItemIds: ['pate'] },
      { billIndex: 3, orderItemIds: ['freeze'] },
    ];
    const matches = proposeMatches(highlands, withVolume, members, hints);
    expect(matches.map((match) => match.orderItemId)).toEqual(['small', 'medium', 'pate', 'freeze']);
    // "PhinDi" vs "Phin Di" and the cup volume are not reported as a different item.
    expect(audit(highlands, withVolume, members, matches)).toEqual([]);
  });

  it('still asks when the bill name is really different from the menu name', () => {
    const renamed = variants.map((item) =>
      item.id === 'pate' ? { ...item, itemName: 'Bánh mì que Patê' } : item,
    );
    const matches = proposeMatches(highlands, renamed, members, mockSuggestions(highlands, variants));
    expect(audit(highlands, renamed, members, matches).map((difference) => difference.type)).toContain(
      'ITEM',
    );
  });

  it('still refuses a volume-only size the bill does not print', () => {
    const odd = [{ ...variants[3], selectedOptions: [{ optionType: 'SIZE', name: '16oz' }] }];
    const matches = proposeMatches(highlands, odd, members, [{ billIndex: 3, orderItemIds: ['freeze'] }]);
    expect(matches).toEqual([]);
  });

  it('recognizes an explicit size alias even with a price change', () => {
    const changed = {
      ...highlands,
      subtotal: 179000,
      totalAmount: 159000,
      items: [
        {
          ...highlands.items[0],
          itemName: 'Phin Di Hạnh Nhân (Size S)',
          unitPrice: 46000,
          totalAmount: 46000,
        },
        ...highlands.items.slice(1),
      ],
    };
    const matches = proposeMatches(changed, variants, members, mockSuggestions(changed, variants));
    expect(matches[0].orderItemId).toBe('small');
    const types = audit(changed, variants, members, matches).map((difference) => difference.type);
    expect(types).toEqual(['PRICE']);
  });

  it('does not assign any item when AI omits its suggestion', () => {
    expect(proposeMatches(highlands, variants, members, [])).toEqual([]);
  });

  it('vetoes a wrong size suggested by AI without choosing a different product', () => {
    const suggestions = [{ billIndex: 0, orderItemIds: ['medium'] }];
    expect(proposeMatches(highlands, variants, members, suggestions)).toEqual([]);
  });

  it('never uses a model hint to guess an omitted size', () => {
    const ambiguous = {
      ...highlands,
      items: [{ ...highlands.items[0], itemName: 'Phin Di Hạnh Nhân' }],
    };
    const suggestions = [{ billIndex: 0, orderItemIds: ['small'] }];
    expect(proposeMatches(ambiguous, variants, members, suggestions)).toEqual([]);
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
