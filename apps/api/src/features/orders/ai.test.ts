import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildOrder, fixtureChat } from './ai';
import { priceItem } from './pricing';

const ids = [
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000003',
  '00000000-0000-4000-8000-000000000004',
];
const catalog = [
  { id: ids[0], name: 'Mì bò', basePrice: '55000', options: [] },
  { id: ids[1], name: 'Mì gà', basePrice: '45000', options: [] },
];

afterEach(() => vi.unstubAllEnvs());

describe('order fixture', () => {
  it('matches four members, reference, quantity and changed order', async () => {
    vi.stubEnv('AI_PROVIDER', 'mock');
    const data = fixtureChat(catalog, ids);
    const { output } = await buildOrder(data);
    expect(output.lines).toHaveLength(4);
    expect(output.lines.find((line) => line.memberId === ids[0])).toMatchObject({
      menuItemId: ids[1],
      isChanged: true,
    });
    expect(output.lines.find((line) => line.memberId === ids[1])?.menuItemId).toBe(ids[0]);
    expect(output.lines.find((line) => line.memberId === ids[2])?.quantity).toBe(2);
  });

  it('does not price an unspecified size in the generic mock provider', async () => {
    vi.stubEnv('AI_PROVIDER', 'mock');
    const sized = [
      { ...catalog[0], options: [{ id: ids[3], name: 'Vừa', optionType: 'SIZE', additionalPrice: '5000' }] },
    ];
    const { output } = await buildOrder(fixtureChat(sized, [ids[0]]));
    expect(output.lines).toHaveLength(0);
    expect(output.needsChoice).toMatchObject([{ candidateMenuItemIds: [ids[0]] }]);
  });

  it('uses database prices and rejects foreign options', () => {
    const line = { memberId: ids[0], menuItemId: ids[0], quantity: 2, optionIds: [] };
    expect(priceItem(line, catalog, ids).unitPrice).toBe(55000n);
    expect(() => priceItem({ ...line, optionIds: [ids[3]] }, catalog, ids)).toThrow();
  });
});

describe('Highlands fixture', () => {
  const makeId = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const drink = (n: number, name: string, prices: number[]) => ({
    id: makeId(n),
    name,
    basePrice: String(prices[0]),
    options: ['Nhỏ', 'Vừa', 'Lớn'].map((label, i) => ({
      id: makeId(n * 10 + i),
      name: label,
      optionType: 'SIZE',
      additionalPrice: String(prices[i] - prices[0]),
    })),
  });
  const highlands = [
    drink(10, 'Phin Sữa Đá', [29000, 39000, 45000]),
    drink(11, 'Trà Sen Vàng', [45000, 55000, 65000]),
    drink(12, 'Freeze Trà Xanh', [55000, 65000, 69000]),
    drink(13, 'Combo Hứng Khởi', [39000, 47000, 49000]),
    drink(14, 'PhinDi Hạnh Nhân', [45000, 49000, 55000]),
    drink(15, 'PhinDi Kem Sữa', [45000, 49000, 55000]),
    drink(16, 'PhinDi Choco', [45000, 49000, 55000]),
    { id: makeId(17), name: 'Bánh Chuối', basePrice: '29000', options: [] },
    { id: makeId(18), name: 'Patê', basePrice: '19000', options: [] },
  ];

  it('covers shorthand, sizes, reference, change, cancellation, combo and ambiguity', async () => {
    vi.stubEnv('AI_PROVIDER', 'mock');
    const data = fixtureChat(highlands, ids);
    expect(data.messages).toHaveLength(11);
    const { output } = await buildOrder(data);
    expect(output.lines).toHaveLength(6);
    expect(output.lines.find((line) => line.memberId === ids[0])).toMatchObject({
      menuItemId: makeId(11),
      isChanged: true,
      note: 'ít đá',
      optionIds: [makeId(111)],
    });
    expect(output.lines.find((line) => line.memberId === ids[1])?.menuItemId).toBe(makeId(10));
    expect(output.lines.find((line) => line.memberId === ids[2])?.quantity).toBe(2);
    expect(output.lines.some((line) => line.menuItemId === makeId(17))).toBe(false);
    expect(output.needsChoice).toHaveLength(1);
    expect(output.needsChoice[0].candidateMenuItemIds).toEqual([makeId(14), makeId(15), makeId(16)]);
    const total = output.lines.reduce(
      (sum, line) => sum + priceItem(line, highlands, ids).unitPrice * BigInt(line.quantity),
      0n,
    );
    expect(total).toBe(313000n);
  });

  it('does not invent prices or option IDs when a requested size is missing', async () => {
    vi.stubEnv('AI_PROVIDER', 'mock');
    const incomplete = highlands.map((item) => (item.id === makeId(11) ? { ...item, options: [] } : item));
    const { output } = await buildOrder(fixtureChat(incomplete, ids));
    expect(output.lines.some((line) => line.menuItemId === makeId(11))).toBe(false);
    const missingSize = output.needsChoice.filter((entry) => entry.candidateMenuItemIds.includes(makeId(11)));
    expect(missingSize).toHaveLength(2);
  });
});
