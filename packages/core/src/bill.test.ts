import { describe, expect, it } from 'vitest';
import { allocate, billShares, MoneyError, sum } from './index';

const share = (r: ReturnType<typeof billShares>, id: string) => r.find((s) => s.memberId === id)!.total;

describe('allocate', () => {
  it('always adds up exactly', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(sum(allocate(278_000, [3, 7, 11]))).toBe(278_000);
  });
  it('gives leftover đồng to the largest remainders, ties to the earlier person', () => {
    expect(allocate(10, [1, 2])).toEqual([3, 7]);
    expect(allocate(2, [1, 1, 1])).toEqual([1, 1, 0]);
  });
  it('rejects decimals and impossible splits', () => {
    expect(() => allocate(10.5, [1])).toThrow(MoneyError);
    expect(() => allocate(10, [])).toThrow(MoneyError);
    expect(() => allocate(10, [0, 0])).toThrow(MoneyError);
    expect(allocate(0, [0, 0])).toEqual([0, 0]);
  });
});

describe('billShares', () => {
  it('splits the 278k bill into 48k / 80k / 150k', () => {
    const r = billShares({
      lines: [
        { id: 'tra-sua', amount: 48_000, sharedBy: [{ memberId: 'thao' }] },
        { id: 'com-ga', amount: 80_000, sharedBy: [{ memberId: 'phon' }] },
        { id: 'lau', amount: 150_000, sharedBy: [{ memberId: 'vu' }] },
      ],
      paidTotal: 278_000,
    });
    expect(r.map((s) => [s.memberId, s.total])).toEqual([
      ['thao', 48_000],
      ['phon', 80_000],
      ['vu', 150_000],
    ]);
  });

  it('applies a voucher only to the chosen lines, in proportion to price', () => {
    const r = billShares({
      lines: [
        { id: 'a', amount: 60_000, sharedBy: [{ memberId: 'vu' }] },
        { id: 'b', amount: 40_000, sharedBy: [{ memberId: 'thao' }] },
        { id: 'c', amount: 50_000, sharedBy: [{ memberId: 'phon' }] },
      ],
      adjustments: [{ id: 'v', kind: 'discount', amount: 20_000, lineIds: ['a', 'b'], split: 'by_price' }],
      paidTotal: 130_000,
    });
    expect(share(r, 'vu')).toBe(48_000);
    expect(share(r, 'thao')).toBe(32_000);
    expect(share(r, 'phon')).toBe(50_000);
  });

  it('splits a voucher with odd đồng without losing any', () => {
    const r = billShares({
      lines: [
        { id: 'pizza', amount: 100_000, sharedBy: [{ memberId: 'a' }, { memberId: 'b' }, { memberId: 'c' }] },
      ],
      adjustments: [{ id: 'v', kind: 'discount', amount: 10_001, split: 'equal' }],
      paidTotal: 89_999,
    });
    // 100k → 33,334 / 33,333 / 33,333 and the voucher → 3,334 / 3,334 / 3,333.
    expect(r.map((s) => s.total)).toEqual([30_000, 29_999, 30_000]);
    expect(sum(r.map((s) => s.total))).toBe(89_999);
  });

  it('handles a bill with one line', () => {
    const r = billShares({
      lines: [{ id: 'x', amount: 35_000, sharedBy: [{ memberId: 'vu' }] }],
      paidTotal: 35_000,
    });
    expect(r).toEqual([{ memberId: 'vu', subtotal: 35_000, discount: 0, fee: 0, total: 35_000 }]);
  });

  it('handles a zero voucher', () => {
    const r = billShares({
      lines: [{ id: 'x', amount: 35_000, sharedBy: [{ memberId: 'vu' }] }],
      adjustments: [{ id: 'v', kind: 'discount', amount: 0, split: 'by_price' }],
      paidTotal: 35_000,
    });
    expect(share(r, 'vu')).toBe(35_000);
  });

  it('splits a shared dish by portions', () => {
    const r = billShares({
      lines: [
        { id: 'lau', amount: 300_000, sharedBy: [{ memberId: 'vu', weight: 2 }, { memberId: 'thao' }] },
      ],
      paidTotal: 300_000,
    });
    expect(share(r, 'vu')).toBe(200_000);
    expect(share(r, 'thao')).toBe(100_000);
  });

  it('adds a shipping fee equally', () => {
    const r = billShares({
      lines: [
        { id: 'a', amount: 50_000, sharedBy: [{ memberId: 'vu' }] },
        { id: 'b', amount: 70_000, sharedBy: [{ memberId: 'thao' }] },
      ],
      adjustments: [{ id: 'ship', kind: 'fee', amount: 15_000, split: 'equal' }],
      paidTotal: 135_000,
    });
    expect(share(r, 'vu')).toBe(57_500);
    expect(share(r, 'thao')).toBe(77_500);
  });

  it('never gives someone more discount than they spent', () => {
    const r = billShares({
      lines: [
        { id: 'tra', amount: 5_000, sharedBy: [{ memberId: 'vu' }] },
        { id: 'lau', amount: 95_000, sharedBy: [{ memberId: 'thao' }] },
      ],
      adjustments: [{ id: 'v', kind: 'discount', amount: 30_000, split: 'equal' }],
      paidTotal: 70_000,
    });
    expect(share(r, 'vu')).toBe(0);
    expect(share(r, 'thao')).toBe(70_000);
  });

  it('refuses a bill that does not match what was paid', () => {
    expect(() =>
      billShares({ lines: [{ id: 'x', amount: 35_000, sharedBy: [{ memberId: 'vu' }] }], paidTotal: 30_000 }),
    ).toThrow(/doesn't add up/);
  });

  it('refuses lines nobody had, and vouchers bigger than their lines', () => {
    expect(() => billShares({ lines: [{ id: 'x', amount: 1_000, sharedBy: [] }], paidTotal: 1_000 })).toThrow(
      MoneyError,
    );
    expect(() =>
      billShares({
        lines: [{ id: 'x', amount: 10_000, sharedBy: [{ memberId: 'vu' }] }],
        adjustments: [{ id: 'v', kind: 'discount', amount: 20_000, split: 'by_price' }],
        paidTotal: 0,
      }),
    ).toThrow(/more than the lines/);
  });
});
