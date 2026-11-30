import { describe, expect, it } from 'vitest';
import { allocate, billShares, defaultAllocation } from './split';
import type { Match, Receipt } from './schema';

const receipt: Receipt = {
  merchantName: 'Highlands',
  billNumber: null,
  subtotal: 178000,
  totalDiscount: 20000,
  totalFee: 0,
  totalAmount: 158000,
  items: [
    { itemName: 'Small', quantity: 1, unitPrice: 45000, totalAmount: 45000 },
    { itemName: 'Medium', quantity: 1, unitPrice: 49000, totalAmount: 49000 },
    { itemName: 'Pate', quantity: 1, unitPrice: 19000, totalAmount: 19000 },
    { itemName: 'Freeze', quantity: 1, unitPrice: 65000, totalAmount: 65000 },
  ],
};
const matches: Match[] = ['a', 'b', 'b', 'c'].map((memberId, billIndex) => ({
  memberId,
  billIndex,
  orderItemId: null,
  quantity: 1,
}));

describe('integer bill splitting', () => {
  it('splits Highlands by gross with exact VND rounding', () => {
    const shares = billShares(receipt, matches, defaultAllocation);
    expect(shares.map((row) => row.discountAmount)).toEqual([5056n, 7641n, 7303n]);
    expect(shares.map((row) => row.finalAmount)).toEqual([39944n, 60359n, 57697n]);
  });

  it('limits selected discounts to their owners and divides equally on request', () => {
    const shares = billShares(receipt, matches, { method: 'EQUAL', billIndices: [0, 2] });
    expect(shares.map((row) => row.discountAmount)).toEqual([10000n, 10000n, 0n]);
    expect(shares.map((row) => row.finalAmount)).toEqual([35000n, 58000n, 65000n]);
  });

  it('uses stable largest remainder for fees and exact arithmetic for large products', () => {
    const shares = billShares({ ...receipt, totalFee: 1, totalAmount: 158001 }, matches, defaultAllocation);
    expect(shares.map((row) => row.feeAmount)).toEqual([0n, 1n, 0n]);
    expect([...allocate(100000000000n, [{ memberId: 'a', weight: 100000000000n }])]).toEqual([
      ['a', 100000000000n],
    ]);
  });

  it('rejects impossible discounts, incomplete assignments and duplicate selected indices', () => {
    expect(() => billShares(receipt, matches, { method: 'PROPORTIONAL', billIndices: [2] })).toThrow();
    expect(() => billShares(receipt, matches.slice(1), defaultAllocation)).toThrow();
    expect(() => billShares(receipt, matches, { method: 'EQUAL', billIndices: [0, 0] })).toThrow();
  });

  it('handles zero discount and one-member bills', () => {
    const shares = billShares(
      { ...receipt, totalDiscount: 0, totalAmount: 178000 },
      matches.map((match) => ({ ...match, memberId: 'a' })),
      defaultAllocation,
    );
    expect(shares).toEqual([
      { memberId: 'a', itemAmount: 178000n, discountAmount: 0n, feeAmount: 0n, finalAmount: 178000n },
    ]);
  });
});

describe('independent receipt discounts', () => {
  it('allocates distinct promotions independently and rejects overlap', () => {
    const receipt: Receipt = {
      merchantName: null,
      billNumber: null,
      subtotal: 200000,
      totalDiscount: 40000,
      totalFee: 0,
      totalAmount: 160000,
      items: [
        { itemName: 'A', quantity: 1, unitPrice: 100000, totalAmount: 100000 },
        { itemName: 'B', quantity: 1, unitPrice: 100000, totalAmount: 100000 },
      ],
    };
    const matches = [
      { billIndex: 0, orderItemId: null, memberId: 'a', quantity: 1 },
      { billIndex: 1, orderItemId: null, memberId: 'b', quantity: 1 },
    ];
    const discounts = [
      { amount: 30000, method: 'PROPORTIONAL' as const, billIndices: [0] },
      { amount: 10000, method: 'PROPORTIONAL' as const, billIndices: [1] },
    ];
    const shares = billShares(receipt, matches, { method: 'PROPORTIONAL', discounts });
    expect(shares.map((share) => share.finalAmount)).toEqual([70000n, 90000n]);
    expect(() =>
      billShares(receipt, matches, {
        method: 'PROPORTIONAL',
        discounts: [discounts[0], { ...discounts[1], billIndices: [0] }],
      }),
    ).toThrow();
  });
});

describe('discount allocation acceptance example', () => {
  // A buys 30.000đ, B buys 70.000đ, 20.000đ discount on the whole bill.
  const twoPeople = (totalFee: number): Receipt => ({
    merchantName: 'Quán A',
    billNumber: null,
    subtotal: 100000,
    totalDiscount: 20000,
    totalFee,
    totalAmount: 80000 + totalFee,
    items: [
      { itemName: 'Trà sữa', quantity: 1, unitPrice: 30000, totalAmount: 30000 },
      { itemName: 'Cơm gà', quantity: 1, unitPrice: 70000, totalAmount: 70000 },
    ],
  });
  const ab: Match[] = ['a', 'b'].map((memberId, billIndex) => ({
    memberId,
    billIndex,
    orderItemId: null,
    quantity: 1,
  }));

  it('PROPORTIONAL gives the bigger order the bigger discount', () => {
    const shares = billShares(twoPeople(0), ab, { method: 'PROPORTIONAL' });
    expect(shares.map((row) => row.discountAmount)).toEqual([6000n, 14000n]);
    expect(shares.map((row) => row.finalAmount)).toEqual([24000n, 56000n]);
  });

  it('EQUAL splits only the discount evenly', () => {
    const shares = billShares(twoPeople(0), ab, { method: 'EQUAL' });
    expect(shares.map((row) => row.discountAmount)).toEqual([10000n, 10000n]);
    expect(shares.map((row) => row.finalAmount)).toEqual([20000n, 60000n]);
  });

  it('EQUAL still splits fees by item amount', () => {
    const shares = billShares(twoPeople(10000), ab, { method: 'EQUAL' });
    expect(shares.map((row) => row.discountAmount)).toEqual([10000n, 10000n]);
    expect(shares.map((row) => row.feeAmount)).toEqual([3000n, 7000n]);
    expect(shares.map((row) => row.finalAmount)).toEqual([23000n, 67000n]);
  });
});
