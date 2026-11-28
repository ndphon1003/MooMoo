import { describe, expect, it } from 'vitest';
import { fixtureChat } from './ai';
import type { CatalogItem } from './pricing';
import { priceItem } from './pricing';
import { reconcileExplicitRequests } from './reconcile';
import type { Output } from './schema';

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const members = [1, 2, 3, 4].map(id);
const drink = (n: number, name: string, prices: number[]): CatalogItem => ({
  id: id(n),
  name,
  basePrice: String(prices[0]),
  options: ['Nhỏ', 'Vừa', 'Lớn'].map((label, i) => ({
    id: id(n * 10 + i),
    name: label,
    optionType: 'SIZE',
    additionalPrice: String(prices[i] - prices[0]),
  })),
});
const food = (n: number, name: string, price: number): CatalogItem => ({
  id: id(n),
  name,
  basePrice: String(price),
  options: [],
});

// Sanitized catalog structure from the observed extraction, including missing combo sizes.
// No real database IDs, accounts or image contents are needed to run these tests.
const menu = [
  drink(10, 'Phin Sữa Đá', [29000, 39000, 45000]),
  drink(11, 'Trà Sen Vàng', [45000, 55000, 65000]),
  drink(12, 'Freeze Trà Xanh', [55000, 65000, 69000]),
  food(13, 'Combo Húng Khói', 39000),
  drink(14, 'Phin Di Hạnh Nhân', [45000, 49000, 55000]),
  drink(15, 'Phin Di Kem Sữa', [45000, 49000, 55000]),
  drink(16, 'Phin Di Choco', [45000, 49000, 55000]),
  food(17, 'Bánh Chuối', 29000),
  food(18, 'Pate', 19000),
  drink(19, 'Phin Đen Đá', [29000, 35000, 39000]),
  drink(20, 'Bạc Xiu', [29000, 39000, 45000]),
  ...['Trà Thạch Đào', 'Trà Thanh Đào', 'Trà Thạch Vải', 'Trà Xanh Đậu Đỏ'].map((name, i) =>
    drink(21 + i, name, [45000, 55000, 65000]),
  ),
  ...['Caramel Phin Freeze', 'Cookies & Cream', 'Freeze Sô-Cô-La', 'Classic Phin Freeze'].map((name, i) =>
    drink(25 + i, name, [55000, 65000, 69000]),
  ),
  ...[
    'Mousse Cacao',
    'Phô Mai Chanh Dây',
    'Passion Fruit Cheese Cake',
    'Bánh Su Kem',
    'Phô Mai Caramel',
    'Tiramisu',
    'Sô-Cô-La Highlands',
    'Mousse Đào',
    'Sữa Chua Phô Mai',
    'Gà Phô Mai',
    'Bò xốt phô mai',
    'Combo Chuyển Trò',
  ].map((name, i) =>
    food(
      30 + i,
      name,
      [35000, 29000, 29000, 29000, 35000, 35000, 35000, 35000, 39000, 19000, 25000, 69000][i],
    ),
  ),
];
function scenario() {
  const data = fixtureChat(menu, members);
  const line = (
    member: number,
    item: number,
    quantity: number,
    option: number,
    message: number,
  ): Output['lines'][number] => ({
    memberId: members[member],
    menuItemId: id(item),
    quantity,
    optionIds: [id(option)],
    note: null,
    isChanged: false,
    sources: [{ messageId: 'highlands-' + message, sourceType: 'REQUEST' }],
  });
  const buyer = line(0, 11, 1, 111, 2);
  buyer.sources.push({ messageId: 'highlands-6', sourceType: 'CHANGE' });
  buyer.isChanged = true;
  buyer.note = 'ít đá';
  const tea = line(2, 11, 2, 110, 4);
  tea.sources.push({ messageId: 'highlands-7', sourceType: 'CHANGE' });
  tea.isChanged = true;
  const output: Output = {
    lines: [buyer, tea, line(3, 12, 1, 121, 5), line(3, 14, 1, 141, 10)],
    needsChoice: [3, 8, 9].map((n) => ({
      memberId: data.messages[n - 1].memberId,
      sourceMessageId: 'highlands-' + n,
      question: 'Cần xác nhận',
      candidateMenuItemIds: [],
    })),
  };
  return { data, output };
}

describe('explicit catalog and temporal reconciliation', () => {
  it('repairs the observed result with the extracted 31-item catalog, without inventing combo options', () => {
    const { data, output } = scenario();
    expect(data.catalog).toHaveLength(31);
    const fixed = reconcileExplicitRequests(data, output);
    expect(fixed.lines).toHaveLength(5);
    expect(fixed.lines.find((line) => line.menuItemId === id(10))).toMatchObject({
      memberId: members[1],
      optionIds: [id(102)],
      sources: [
        { messageId: 'highlands-2', sourceType: 'REFERENCE' },
        { messageId: 'highlands-3', sourceType: 'REQUEST' },
      ],
    });
    expect(fixed.lines.find((line) => line.menuItemId === id(18))?.quantity).toBe(1);
    expect(fixed.lines.find((line) => line.memberId === members[2])?.isChanged).toBe(false);
    expect(fixed.needsChoice).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceMessageId: 'highlands-8' }),
        expect.objectContaining({
          sourceMessageId: 'highlands-10',
          candidateMenuItemIds: [id(14), id(15), id(16)],
        }),
      ]),
    );
    expect(fixed.needsChoice).toHaveLength(2);
    const subtotal = fixed.lines.reduce(
      (sum, line) => sum + priceItem(line, data.catalog, members).unitPrice * BigInt(line.quantity),
      0n,
    );
    expect(subtotal).toBe(274000n);
  });

  it('uses corrected combo size options only when supplied in the real catalog', () => {
    const { data, output } = scenario();
    data.catalog = data.catalog.map((item) =>
      item.id === id(13) ? drink(13, 'Combo Hứng Khởi', [39000, 47000, 49000]) : item,
    );
    const fixed = reconcileExplicitRequests(data, output);
    expect(fixed.lines.find((line) => line.menuItemId === id(13))?.optionIds).toEqual([id(130)]);
    expect(fixed.needsChoice).toHaveLength(1);
  });

  it('corrects a historical copy even when the AI cited the right message but selected the later item', () => {
    const { data, output } = scenario();
    output.needsChoice = output.needsChoice.filter((entry) => entry.sourceMessageId !== 'highlands-3');
    output.lines.push({
      memberId: members[1],
      menuItemId: id(11),
      quantity: 1,
      optionIds: [id(112)],
      note: null,
      isChanged: false,
      sources: [
        { messageId: 'highlands-2', sourceType: 'REFERENCE' },
        { messageId: 'highlands-3', sourceType: 'REQUEST' },
      ],
    });
    const fixed = reconcileExplicitRequests(data, output);
    expect(
      fixed.lines.find((line) => line.memberId === members[1] && line.menuItemId === id(10)),
    ).toMatchObject({ optionIds: [id(102)] });
  });

  it('does not restore an earlier request after a later uncertain update', () => {
    const { data, output } = scenario();
    data.messages.push({
      id: 'later-update',
      memberId: members[1],
      content: 'Thôi bỏ hết nha.',
      createdAt: '2026-01-01T12:11:00.000Z',
    });
    const fixed = reconcileExplicitRequests(data, output);
    expect(fixed.lines.some((line) => line.memberId === members[1])).toBe(false);
  });

  it('does not choose a duplicate matching item across menus', () => {
    const { data, output } = scenario();
    data.catalog = [...data.catalog, food(99, 'Patê', 21000)];
    const fixed = reconcileExplicitRequests(data, output);
    expect(fixed.lines.some((line) => line.menuItemId === id(18))).toBe(false);
    expect(
      fixed.needsChoice.find((entry) => entry.sourceMessageId === 'highlands-9')?.candidateMenuItemIds,
    ).toEqual([id(18), id(99)]);
  });
});
