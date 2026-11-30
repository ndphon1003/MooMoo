import { describe, expect, it } from 'vitest';
import { explainSplit, type ExplainableBill } from './explain';

// Screen 18 sample: 2 × Mì cay kim chi bò (70.000) for P and T, 1 × Mì cay kim chi gà (60.000) for V,
// 20.000 voucher on the noodles split by price, 6.000 fee split equally.
const bill: ExplainableBill = {
  items: [
    {
      id: 'bo',
      itemName: 'Mì cay kim chi bò',
      unitPrice: 70000n,
      matches: [
        { id: 'm-p', matchedQuantity: 1 },
        { id: 'm-t', matchedQuantity: 1 },
      ],
    },
    {
      id: 'ga',
      itemName: 'Mì cay kim chi gà',
      unitPrice: 60000n,
      matches: [{ id: 'm-v', matchedQuantity: 1 }],
    },
    { id: 'tra', itemName: 'Trà đá', unitPrice: 5000n, matches: [{ id: 'm-v2', matchedQuantity: 2 }] },
  ],
  adjustments: [
    {
      id: 'voucher',
      type: 'DISCOUNT',
      name: 'GIAM 10% MON MI',
      voucherCode: 'GIAM10',
      amount: 20000n,
      allocationMethod: 'PROPORTIONAL',
      items: [{ billItemId: 'bo' }, { billItemId: 'ga' }],
    },
    {
      id: 'fee',
      type: 'FEE',
      name: 'Receipt fee',
      voucherCode: null,
      amount: 6000n,
      allocationMethod: 'EQUAL',
      items: [],
    },
  ],
  splits: [
    {
      memberId: 'v',
      finalAmount: 66000n,
      // Stored out of order on purpose: the explanation sorts item, voucher, fee.
      details: [
        {
          type: 'FEE',
          amount: 2000n,
          explanation: 'Receipt fee',
          billItemMatchId: null,
          adjustmentId: 'fee',
        },
        {
          type: 'DISCOUNT',
          amount: 6000n,
          explanation: 'Receipt discount',
          billItemMatchId: null,
          adjustmentId: 'voucher',
        },
        {
          type: 'ITEM',
          amount: 60000n,
          explanation: 'Mì cay kim chi gà',
          billItemMatchId: 'm-v',
          adjustmentId: null,
        },
        { type: 'ITEM', amount: 10000n, explanation: 'Trà đá', billItemMatchId: 'm-v2', adjustmentId: null },
      ],
    },
    {
      memberId: 'p',
      finalAmount: 65000n,
      details: [
        {
          type: 'ITEM',
          amount: 70000n,
          explanation: 'Mì cay kim chi bò',
          billItemMatchId: 'm-p',
          adjustmentId: null,
        },
        {
          type: 'DISCOUNT',
          amount: 7000n,
          explanation: 'Receipt discount',
          billItemMatchId: null,
          adjustmentId: 'voucher',
        },
        {
          type: 'FEE',
          amount: 2000n,
          explanation: 'Receipt fee',
          billItemMatchId: null,
          adjustmentId: 'fee',
        },
      ],
    },
    {
      memberId: 't',
      finalAmount: 65000n,
      details: [
        {
          type: 'ITEM',
          amount: 70000n,
          explanation: 'Mì cay kim chi bò',
          billItemMatchId: 'm-t',
          adjustmentId: null,
        },
        {
          type: 'DISCOUNT',
          amount: 7000n,
          explanation: 'Receipt discount',
          billItemMatchId: null,
          adjustmentId: 'voucher',
        },
        {
          type: 'FEE',
          amount: 2000n,
          explanation: 'Receipt fee',
          billItemMatchId: null,
          adjustmentId: 'fee',
        },
      ],
    },
  ],
};

describe('split explanation (SP-03)', () => {
  it('lists items, the voucher share and the fee share, and they add up to the share', () => {
    const v = explainSplit(bill, bill.splits[0]);
    expect(v.lines.map((line) => [line.type, line.name, line.amount])).toEqual([
      ['ITEM', 'Mì cay kim chi gà', '60000'],
      ['ITEM', 'Trà đá', '10000'],
      ['DISCOUNT', 'GIAM 10% MON MI', '-6000'],
      ['FEE', 'Receipt fee', '2000'],
    ]);
    expect(v.lines[1]).toMatchObject({ quantity: 2, unitPrice: '5000', billItemId: 'tra' });
    expect(v.lines[2]).toMatchObject({
      voucherCode: 'GIAM10',
      adjustmentAmount: '20000',
      method: 'PROPORTIONAL',
      itemCount: 2,
    });
    expect(v.lines[3]).toMatchObject({ method: 'EQUAL', itemCount: null });
    expect(v).toMatchObject({ total: '66000', matchesShare: true });
  });

  it('adds up to every member share, and the shares to the bill total', () => {
    const explained = bill.splits.map((split) => explainSplit(bill, split));
    expect(explained.every((e) => e.matchesShare)).toBe(true);
    const lineSum = explained.flatMap((e) => e.lines).reduce((sum, line) => sum + BigInt(line.amount), 0n);
    expect(lineSum).toBe(196000n); // 205.000 items − 20.000 voucher + 6.000 fee
  });

  it('flags a split whose stored details do not add up instead of hiding it', () => {
    const broken = { ...bill.splits[1], finalAmount: 64000n };
    expect(explainSplit(bill, broken)).toMatchObject({ total: '65000', matchesShare: false });
  });

  it('falls back to the stored label when the match or adjustment is gone', () => {
    const orphan = {
      memberId: 'x',
      finalAmount: 9000n,
      details: [
        {
          type: 'ITEM',
          amount: 10000n,
          explanation: 'Bánh flan',
          billItemMatchId: 'gone',
          adjustmentId: null,
        },
        {
          type: 'DISCOUNT',
          amount: 1000n,
          explanation: 'Receipt discount',
          billItemMatchId: null,
          adjustmentId: null,
        },
      ],
    };
    const e = explainSplit(bill, orphan);
    expect(e.lines[0]).toMatchObject({ name: 'Bánh flan', quantity: 1, unitPrice: null, billItemId: null });
    expect(e.lines[1]).toMatchObject({ name: 'Receipt discount', amount: '-1000', adjustmentAmount: null });
    expect(e.matchesShare).toBe(true);
  });
});
