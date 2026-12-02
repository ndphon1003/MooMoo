import { describe, expect, it } from 'vitest';
import { fixtureChat } from './ai';
import type { CatalogItem } from './pricing';
import { priceItem } from './pricing';
import {
  ambiguityDetails,
  classifyAction,
  reconcileExplicitRequests,
  requireGeneratedSizes,
} from './reconcile';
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

describe('grounded Vietnamese short names', () => {
  function data(content: string, catalog = [food(18, 'Bánh mì que Patê', 19000)]) {
    return {
      catalog,
      members: [{ id: members[0], name: 'Buyer' }],
      messages: [{ id: 'm1', memberId: members[0], content, createdAt: new Date(0).toISOString() }],
    };
  }

  it.each([
    ['thêm pate', 1],
    ['cho tôi thêm Patê nha', 1],
    ['cho tôi 2 pate', 2],
    ['thêm hai patê', 2],
  ])('resolves %s against the full menu label', (content, quantity) => {
    const result = reconcileExplicitRequests(data(content), { lines: [], needsChoice: [] });
    expect(result.lines).toEqual([
      expect.objectContaining({
        memberId: members[0],
        menuItemId: id(18),
        quantity,
        sources: [{ messageId: 'm1', sourceType: 'REQUEST' }],
      }),
    ]);
    expect(result.needsChoice).toEqual([]);
  });

  it('keeps a short label ambiguous when it belongs to more than one catalog item', () => {
    const result = reconcileExplicitRequests(
      data('thêm pate', [food(18, 'Bánh mì que Patê', 19000), food(19, 'Patê', 25000)]),
      { lines: [], needsChoice: [] },
    );
    expect(result.lines).toEqual([]);
    expect(result.needsChoice).toEqual([
      expect.objectContaining({ candidateMenuItemIds: [id(19), id(18)] }),
    ]);
  });

  it.each(['thêm vài pate', 'thêm thông tin', 'pate giá bao nhiêu'])(
    'does not invent a single purchase for %s',
    (content) => {
      expect(reconcileExplicitRequests(data(content), { lines: [], needsChoice: [] }).lines).toEqual([]);
    },
  );
});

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

  it('applies a later Vietnamese size-only change to the sole size-bearing item, not the food', () => {
    const data = {
      catalog: menu,
      members: members.map((member, i) => ({ id: member, name: 'Member ' + i })),
      messages: [
        { id: 'm1', memberId: members[2], content: 'Cho tôi Phindi Hạnh Nhân size nhỏ' },
        {
          id: 'm2',
          memberId: members[0],
          content: 'Cho tôi giống ông nhưng size lớn, thêm một bánh mì que pate',
        },
        { id: 'm3', memberId: members[1], content: '1 Freeze trà xanh size vừa' },
        { id: 'm4', memberId: members[0], content: 'à thôi đổi của tôi thành size vừa' },
      ].map((message, i) => ({ ...message, createdAt: new Date(i * 1000).toISOString() })),
    };
    const line = (
      member: number,
      item: number,
      optionIds: string[],
      messageId: string,
    ): Output['lines'][number] => ({
      memberId: members[member],
      menuItemId: id(item),
      quantity: 1,
      optionIds,
      note: null,
      isChanged: false,
      sources: [{ messageId, sourceType: 'REQUEST' }],
    });
    const output: Output = {
      lines: [
        line(2, 14, [id(140)], 'm1'),
        line(0, 14, [id(142)], 'm2'),
        line(0, 18, [], 'm2'),
        line(1, 12, [id(121)], 'm3'),
      ],
      needsChoice: [
        { memberId: members[0], sourceMessageId: 'm4', question: 'Cần xác nhận', candidateMenuItemIds: [] },
      ],
    };
    const fixed = reconcileExplicitRequests(data, output);
    expect(
      fixed.lines.find((entry) => entry.memberId === members[0] && entry.menuItemId === id(14)),
    ).toMatchObject({
      optionIds: [id(141)],
      isChanged: true,
      sources: [
        { messageId: 'm2', sourceType: 'REQUEST' },
        { messageId: 'm4', sourceType: 'CHANGE' },
      ],
    });
    expect(fixed.lines.find((entry) => entry.menuItemId === id(18))).toEqual(output.lines[2]);
    expect(fixed.lines[0]).toEqual(output.lines[0]);
    expect(fixed.needsChoice).toHaveLength(0);
    expect(
      fixed.lines.reduce(
        (sum, entry) => sum + priceItem(entry, data.catalog, members).unitPrice * BigInt(entry.quantity),
        0n,
      ),
    ).toBe(178000n);

    const ambiguous = structuredClone(output);
    ambiguous.lines.push(line(0, 12, [id(122)], 'm2'));
    const unresolved = reconcileExplicitRequests(data, ambiguous);
    expect(unresolved.needsChoice).toHaveLength(1);
    expect(
      unresolved.lines.find((entry) => entry.memberId === members[0] && entry.menuItemId === id(14))
        ?.optionIds,
    ).toEqual([id(142)]);

    const later = {
      ...data,
      messages: [
        ...data.messages,
        {
          id: 'm5',
          memberId: members[0],
          content: 'Thôi bỏ hết',
          createdAt: new Date(5000).toISOString(),
        },
      ],
    };
    const cancelled = reconcileExplicitRequests(later, output);
    expect(cancelled.needsChoice).toHaveLength(0);
    expect(cancelled.lines.some((line) => line.memberId === members[0])).toBe(false);
  });

  it('flags a missing independent request even if another line already represents the message', () => {
    const data = {
      catalog: menu,
      members: [{ id: members[0], name: 'Buyer' }],
      messages: [
        {
          id: 'compound',
          memberId: members[0],
          content: 'Cho mình 1 Phin Sữa Đá size M và thêm 2 bánh mì que Patê.',
          createdAt: new Date(0).toISOString(),
        },
      ],
    };
    const output: Output = {
      lines: [
        {
          memberId: members[0],
          menuItemId: id(10),
          quantity: 1,
          optionIds: [id(101)],
          note: null,
          isChanged: false,
          sources: [{ messageId: 'compound', sourceType: 'REQUEST' }],
        },
      ],
      needsChoice: [],
    };
    const fixed = reconcileExplicitRequests(data, output);
    expect(fixed.lines).toHaveLength(1);
    expect(fixed.needsChoice).toMatchObject([
      { sourceMessageId: 'compound', candidateMenuItemIds: [id(18)] },
    ]);
    expect(ambiguityDetails(data, fixed.needsChoice[0])).toMatchObject({ quantity: 2 });
  });

  it('quarantines a sized item without an explicit option instead of pricing the base item', () => {
    const data = {
      catalog: menu,
      members: [{ id: members[0], name: 'Buyer' }],
      messages: [
        { id: 'm1', memberId: members[0], content: 'Cho mình cà phê', createdAt: new Date(0).toISOString() },
      ],
    };
    const line: Output['lines'][number] = {
      memberId: members[0],
      menuItemId: id(10),
      quantity: 2,
      optionIds: [],
      isChanged: false,
      sources: [{ messageId: 'm1', sourceType: 'REQUEST' }],
    };
    expect(() => priceItem(line, data.catalog, members)).toThrow('Explicitly select a size');
    expect(requireGeneratedSizes(data, { lines: [line], needsChoice: [] })).toMatchObject({
      lines: [],
      needsChoice: [{ sourceMessageId: 'm1', candidateMenuItemIds: [id(10)] }],
    });
  });

  it('fails closed at the line cap rather than silently skipping an explicit request', () => {
    const data = {
      catalog: menu,
      members: [{ id: members[0], name: 'Buyer' }],
      messages: [
        {
          id: 'missing',
          memberId: members[0],
          content: 'Cho mình 1 Phin Sữa Đá size M',
          createdAt: new Date(0).toISOString(),
        },
      ],
    };
    const lines: Output['lines'] = Array.from({ length: 200 }, (_, i) => ({
      memberId: members[0],
      menuItemId: id(18),
      quantity: 1,
      optionIds: [],
      isChanged: false,
      sources: [{ messageId: 'other-' + i, sourceType: 'REQUEST' }],
    }));
    expect(() => reconcileExplicitRequests(data, { lines, needsChoice: [] })).toThrow(
      expect.objectContaining({ code: 'order_capacity_exceeded' }),
    );
  });

  it('fails closed when a new unresolved request cannot fit in the ambiguity cap', () => {
    const data = {
      catalog: menu,
      members: [{ id: members[0], name: 'Buyer' }],
      messages: [
        {
          id: 'missing',
          memberId: members[0],
          content: 'Cho mình 1 Phin Sữa Đá',
          createdAt: new Date(0).toISOString(),
        },
      ],
    };
    const needsChoice: Output['needsChoice'] = Array.from({ length: 100 }, (_, i) => ({
      memberId: members[0],
      sourceMessageId: 'other-' + i,
      question: 'Cần xác nhận',
      candidateMenuItemIds: [],
    }));
    expect(() => reconcileExplicitRequests(data, { lines: [], needsChoice })).toThrow(
      expect.objectContaining({ code: 'order_capacity_exceeded' }),
    );
  });

  it.each([
    ['Đổi trà sữa sang cacao', id(102), 1],
    ['Đổi số lượng trà sữa thành 2', id(100), 2],
    ['Trà sữa lấy 3 ly', id(100), 3],
  ] as const)('audits the final compound request after %s', (change, itemId, quantity) => {
    const catalog = [food(100, 'Trà sữa', 30000), food(101, 'Cà phê', 25000), food(102, 'Cacao', 35000)];
    const data = {
      catalog,
      members: [{ id: members[0], name: 'Buyer' }],
      messages: [
        { id: 'm1', content: 'Cho mình 1 trà sữa và 1 cà phê' },
        { id: 'm2', content: change },
      ].map((message, i) => ({
        ...message,
        memberId: members[0],
        createdAt: new Date(i * 1000).toISOString(),
      })),
    };
    const changed: Output['lines'][number] = {
      memberId: members[0],
      menuItemId: itemId,
      quantity,
      optionIds: [],
      isChanged: true,
      sources: [
        { messageId: 'm1', sourceType: 'REQUEST' },
        { messageId: 'm2', sourceType: 'CHANGE' },
      ],
    };
    const coffee: Output['lines'][number] = {
      memberId: members[0],
      menuItemId: id(101),
      quantity: 1,
      optionIds: [],
      isChanged: false,
      sources: [{ messageId: 'm1', sourceType: 'REQUEST' }],
    };
    expect(
      reconcileExplicitRequests(data, { lines: [changed, coffee], needsChoice: [] }).needsChoice,
    ).toEqual([]);
    const incomplete = reconcileExplicitRequests(data, { lines: [coffee], needsChoice: [] });
    expect(incomplete.needsChoice).toMatchObject([{ sourceMessageId: 'm2', candidateMenuItemIds: [itemId] }]);
    expect(ambiguityDetails(data, incomplete.needsChoice[0])).toMatchObject({ actionHint: 'UPDATE' });
  });

  it('does not resurrect a cancelled clause and anchors a stale line to its cancellation', () => {
    const data = {
      catalog: [food(100, 'Trà sữa', 30000), food(101, 'Cà phê', 25000)],
      members: [{ id: members[0], name: 'Buyer' }],
      messages: [
        { id: 'm1', content: 'Cho mình 1 trà sữa và 1 cà phê' },
        { id: 'm2', content: 'Bỏ trà sữa' },
      ].map((message, i) => ({
        ...message,
        memberId: members[0],
        createdAt: new Date(i * 1000).toISOString(),
      })),
    };
    const coffee: Output['lines'][number] = {
      memberId: members[0],
      menuItemId: id(101),
      quantity: 1,
      optionIds: [],
      isChanged: false,
      sources: [{ messageId: 'm1', sourceType: 'REQUEST' }],
    };
    const obsolete = {
      memberId: members[0],
      sourceMessageId: 'm1',
      question: 'Cần xác nhận',
      candidateMenuItemIds: [id(100)],
    };
    expect(reconcileExplicitRequests(data, { lines: [coffee], needsChoice: [obsolete] })).toEqual({
      lines: [coffee],
      needsChoice: [],
    });
    const stale = reconcileExplicitRequests(data, {
      lines: [coffee, { ...coffee, menuItemId: id(100) }],
      needsChoice: [],
    });
    expect(stale.needsChoice).toMatchObject([{ sourceMessageId: 'm2' }]);
    expect(ambiguityDetails(data, stale.needsChoice[0])).toMatchObject({ actionHint: 'REMOVE' });
  });

  it('replays chained replacements and quantity changes in time order', () => {
    const data = {
      catalog: [food(100, 'Trà sữa', 30000), food(101, 'Cà phê', 25000), food(102, 'Cacao', 35000)],
      members: [{ id: members[0], name: 'Buyer' }],
      messages: [
        { id: 'm1', content: 'Cho mình 1 trà sữa và 1 cà phê' },
        { id: 'm2', content: 'Đổi trà sữa sang cacao' },
        { id: 'm3', content: 'Đổi cacao thành 2 ly' },
        { id: 'm4', content: 'Bỏ cà phê' },
      ].map((message, i) => ({
        ...message,
        memberId: members[0],
        createdAt: new Date(i * 1000).toISOString(),
      })),
    };
    const cacao: Output['lines'][number] = {
      memberId: members[0],
      menuItemId: id(102),
      quantity: 2,
      optionIds: [],
      isChanged: true,
      sources: [
        { messageId: 'm1', sourceType: 'REQUEST' },
        { messageId: 'm2', sourceType: 'CHANGE' },
        { messageId: 'm3', sourceType: 'CHANGE' },
      ],
    };
    expect(reconcileExplicitRequests(data, { lines: [cacao], needsChoice: [] })).toEqual({
      lines: [cacao],
      needsChoice: [],
    });
  });

  it('links a compound quantity mismatch instead of allowing an independent addition', () => {
    const data = {
      catalog: [food(100, 'Trà sữa', 30000), food(101, 'Cà phê', 25000)],
      members: [{ id: members[0], name: 'Buyer' }],
      messages: [
        {
          id: 'm1',
          memberId: members[0],
          content: 'Cho mình 2 trà sữa và 1 cà phê',
          createdAt: new Date(0).toISOString(),
        },
      ],
    };
    const line = (menuItemId: string): Output['lines'][number] => ({
      memberId: members[0],
      menuItemId,
      quantity: 1,
      optionIds: [],
      isChanged: false,
      sources: [{ messageId: 'm1', sourceType: 'REQUEST' }],
    });
    const result = reconcileExplicitRequests(data, {
      lines: [line(id(100)), line(id(101))],
      needsChoice: [],
    });
    expect(result.needsChoice).toMatchObject([
      {
        sourceMessageId: 'm1',
        candidateMenuItemIds: [id(100)],
        repair: { mode: 'UPDATE', originalMessageId: 'm1', targetMenuItemId: id(100) },
      },
    ]);
    expect(result.lines).toHaveLength(2);
  });

  it('links a wrong size and a wrong replacement item instead of restoring the original request', () => {
    const catalog = [
      drink(100, 'Trà sữa', [30000, 35000, 40000]),
      food(101, 'Cà phê', 25000),
      food(102, 'Cacao', 30000),
    ];
    const data = {
      catalog,
      members: [{ id: members[0], name: 'Buyer' }],
      messages: [
        {
          id: 'm1',
          memberId: members[0],
          content: 'Cho mình 1 trà sữa size M và 1 cà phê',
          createdAt: new Date(0).toISOString(),
        },
      ],
    };
    const line = (menuItemId: string, optionIds: string[]): Output['lines'][number] => ({
      memberId: members[0],
      menuItemId,
      quantity: 1,
      optionIds,
      isChanged: false,
      sources: [{ messageId: 'm1', sourceType: 'REQUEST' }],
    });
    const output = { lines: [line(id(100), [id(1000)]), line(id(101), [])], needsChoice: [] };
    expect(reconcileExplicitRequests(data, output).needsChoice).toMatchObject([
      { repair: { mode: 'UPDATE', targetMenuItemId: id(100) } },
    ]);
    data.messages.push({
      id: 'm2',
      memberId: members[0],
      content: 'Đổi trà sữa sang cacao',
      createdAt: new Date(1000).toISOString(),
    });
    expect(reconcileExplicitRequests(data, output).needsChoice).toMatchObject([
      {
        sourceMessageId: 'm2',
        candidateMenuItemIds: [id(102)],
        repair: { mode: 'UPDATE', targetMenuItemId: id(100) },
      },
    ]);
    expect(
      reconcileExplicitRequests(data, { lines: [line(id(101), [])], needsChoice: [] }).needsChoice,
    ).toMatchObject([
      {
        sourceMessageId: 'm2',
        candidateMenuItemIds: [id(102)],
        repair: { mode: 'RECOVER', originalMessageId: 'm1' },
      },
    ]);
  });

  it.each(['Bỏ trà sữa', 'Bỏ hết'])('does not keep a cancelled single request: %s', (cancel) => {
    const data = {
      catalog: [food(100, 'Trà sữa', 30000)],
      members: [{ id: members[0], name: 'Buyer' }],
      messages: [
        { id: 'm1', content: 'Cho mình 1 trà sữa' },
        { id: 'm2', content: cancel },
        { id: 'm3', content: 'Cho mình thêm 1 trà sữa' },
      ].map((message, i) => ({
        ...message,
        memberId: members[0],
        createdAt: new Date(i * 1000).toISOString(),
      })),
    };
    const line = (messageId: string): Output['lines'][number] => ({
      memberId: members[0],
      menuItemId: id(100),
      quantity: 1,
      optionIds: [],
      isChanged: false,
      sources: [{ messageId, sourceType: 'REQUEST' }],
    });
    const result = reconcileExplicitRequests(data, { lines: [line('m1'), line('m3')], needsChoice: [] });
    expect(result.lines).toEqual([
      expect.objectContaining({ sources: [{ messageId: 'm3', sourceType: 'REQUEST' }] }),
    ]);
    expect(result.needsChoice).toEqual([]);
  });

  it('quarantines guessed duplicate menu items and respects an exact merchant qualifier', () => {
    const catalog = [
      { ...food(100, 'Cà phê', 30000), merchantName: 'Quán A' },
      { ...food(101, 'Cà phê', 35000), merchantName: 'Quán B' },
      food(102, 'Bánh', 20000),
    ];
    const data = {
      catalog,
      members: [{ id: members[0], name: 'Buyer' }],
      messages: [
        {
          id: 'm1',
          memberId: members[0],
          content: 'Cho mình 1 cà phê và 1 bánh',
          createdAt: new Date(0).toISOString(),
        },
      ],
    };
    const line = (menuItemId: string): Output['lines'][number] => ({
      memberId: members[0],
      menuItemId,
      quantity: 1,
      optionIds: [],
      isChanged: false,
      sources: [{ messageId: 'm1', sourceType: 'REQUEST' }],
    });
    const output = { lines: [line(id(100)), line(id(102))], needsChoice: [] };
    const unknown = reconcileExplicitRequests(data, output);
    expect(unknown.lines).toHaveLength(1);
    expect(unknown.needsChoice).toMatchObject([
      { candidateMenuItemIds: [id(100), id(101)], repair: { mode: 'RECOVER' } },
    ]);
    data.messages[0].content = 'Cho mình 1 cà phê ở Quán A và 1 bánh';
    expect(reconcileExplicitRequests(data, output)).toEqual(output);
  });

  it('distinguishes beef item names from explicit Vietnamese cancellation verbs', () => {
    expect(classifyAction('Cho mình 1 Mì bò')).toBe('ADD');
    expect(classifyAction('Cho minh 1 mi bo')).toBe('ADD');
    expect(classifyAction('Cho mình 2 trà và 1 mì bò')).toBe('ADD');
    expect(classifyAction('Bỏ mì bò')).toBe('REMOVE');
    expect(classifyAction('Mì bò bỏ nhé')).toBe('REMOVE');
    const data = {
      catalog: [food(100, 'Mì bò', 45000)],
      members: [{ id: members[0], name: 'Buyer' }],
      messages: [
        {
          id: 'm1',
          memberId: members[0],
          content: 'Cho mình 1 Mì bò',
          createdAt: new Date(0).toISOString(),
        },
      ],
    };
    const output: Output = {
      lines: [
        {
          memberId: members[0],
          menuItemId: id(100),
          quantity: 1,
          optionIds: [],
          isChanged: false,
          sources: [{ messageId: 'm1', sourceType: 'REQUEST' }],
        },
      ],
      needsChoice: [],
    };
    expect(reconcileExplicitRequests(data, output)).toEqual(output);
  });

  it.each([id(100), id(102), id(103)])(
    'removes a stale line from any step of a verified cancelled replacement chain (%s)',
    (staleId) => {
      const data = {
        catalog: [
          food(100, 'Trà', 30000),
          food(101, 'Bánh', 20000),
          food(102, 'Cà phê', 35000),
          food(103, 'Cacao', 40000),
        ],
        members: [{ id: members[0], name: 'Buyer' }],
        messages: [
          'Cho mình 1 trà và 1 bánh',
          'Đổi trà sang cà phê',
          'Đổi cà phê sang cacao',
          'Bỏ cacao',
          'Cho mình thêm 1 trà',
          'Cho mình thêm 1 cacao',
        ].map((content, i) => ({
          id: 'm' + i,
          content,
          memberId: members[0],
          createdAt: new Date(i * 1000).toISOString(),
        })),
      };
      const line = (
        menuItemId: string,
        messageId: string,
        sourceType: 'REQUEST' | 'CHANGE' = 'REQUEST',
      ): Output['lines'][number] => ({
        memberId: members[0],
        menuItemId,
        quantity: 1,
        optionIds: [],
        note: null,
        isChanged: sourceType === 'CHANGE',
        sources: [{ messageId, sourceType }],
      });
      const stale = line(
        staleId,
        staleId === id(102) ? 'm1' : staleId === id(103) ? 'm2' : 'm0',
        staleId === id(100) ? 'REQUEST' : 'CHANGE',
      );
      const remaining = [line(id(101), 'm0'), line(id(100), 'm4'), line(id(103), 'm5')];
      const result = reconcileExplicitRequests(data, { lines: [stale, ...remaining], needsChoice: [] });
      expect(result.lines).toEqual(remaining);
      expect(result.needsChoice).toEqual([]);
    },
  );

  it('blocks a mixed-provenance historical line rather than deleting an independent reorder', () => {
    const data = {
      catalog: [food(100, 'Trà', 30000), food(101, 'Bánh', 20000), food(102, 'Cà phê', 35000)],
      members: [{ id: members[0], name: 'Buyer' }],
      messages: ['Cho mình 1 trà và 1 bánh', 'Đổi trà sang cà phê', 'Bỏ cà phê', 'Cho mình thêm 1 trà'].map(
        (content, i) => ({
          id: 'm' + i,
          content,
          memberId: members[0],
          createdAt: new Date(i * 1000).toISOString(),
        }),
      ),
    };
    const line = (menuItemId: string): Output['lines'][number] => ({
      memberId: members[0],
      menuItemId,
      quantity: 1,
      optionIds: [],
      isChanged: false,
      sources: [{ messageId: 'm0', sourceType: 'REQUEST' }],
    });
    const mixed = {
      ...line(id(100)),
      quantity: 2,
      sources: [
        { messageId: 'm0', sourceType: 'REQUEST' as const },
        { messageId: 'm3', sourceType: 'REQUEST' as const },
      ],
    };
    const result = reconcileExplicitRequests(data, { lines: [mixed, line(id(101))], needsChoice: [] });
    expect(result.lines).toContainEqual(mixed);
    expect(result.needsChoice).toMatchObject([
      { sourceMessageId: 'm2', repair: { mode: 'UPDATE', targetMenuItemId: id(100) } },
    ]);
  });

  it.each([
    ['Cho mình 10 ly trà', id(100), 10],
    ['Cho mình 10 trà', id(100), 10],
    ['Cho mình 2 phần bánh', id(101), 2],
    ['Cho mình 12 chai trà', id(100), 12],
  ] as const)(
    'reconstructs an explicit quantity and measurement unit: %s',
    (content, menuItemId, quantity) => {
      const data = {
        catalog: [food(100, 'Trà', 30000), food(101, 'Bánh', 20000)],
        members: [{ id: members[0], name: 'Buyer' }],
        messages: [{ id: 'm1', content, memberId: members[0], createdAt: new Date(0).toISOString() }],
      };
      const result = reconcileExplicitRequests(data, { lines: [], needsChoice: [] });
      expect(result.lines).toMatchObject([{ menuItemId, quantity }]);
      expect(result.needsChoice).toEqual([]);
    },
  );

  it('blocks an explicit measured request whose item is absent from the catalog', () => {
    const data = {
      catalog: [food(100, 'Trà', 30000)],
      members: [{ id: members[0], name: 'Buyer' }],
      messages: [
        {
          id: 'm1',
          content: 'Cho mình 10 ly nước cam',
          memberId: members[0],
          createdAt: new Date(0).toISOString(),
        },
      ],
    };
    expect(reconcileExplicitRequests(data, { lines: [], needsChoice: [] })).toMatchObject({
      lines: [],
      needsChoice: [{ sourceMessageId: 'm1', candidateMenuItemIds: [] }],
    });
  });
});

describe('repairs that must not override a verifiable AI answer (OR-02 eval)', () => {
  const opt = (n: number, name: string, optionType = 'CUSTOMIZATION') => ({
    id: id(n),
    name,
    optionType,
    additionalPrice: '0',
  });
  const catalog: CatalogItem[] = [
    { id: id(500), name: 'Mì cay bò', basePrice: '45000', options: [opt(5001, 'Ít cay')] },
    { id: id(501), name: 'Mì cay gà', basePrice: '50000', options: [opt(5011, 'Ít cay')] },
    { id: id(502), name: 'Trà đào', basePrice: '30000', options: [] },
    { id: id(503), name: 'Trà tắc', basePrice: '15000', options: [] },
  ];
  const people = [
    { id: members[0], name: 'Vũ' },
    { id: members[1], name: 'Thảo' },
  ];
  const msg = (n: number, member: number, content: string) => ({
    id: 'm' + n,
    memberId: members[member],
    content,
    createdAt: new Date(Date.UTC(2026, 10, 30, 5, n)).toISOString(),
  });
  type Source = Output['lines'][number]['sources'][number];
  const line = (
    member: number,
    item: number,
    options: number[],
    sources: Source[],
  ): Output['lines'][number] => ({
    memberId: members[member],
    menuItemId: id(item),
    quantity: 1,
    optionIds: options.map(id),
    note: null,
    isChanged: sources.some((source) => source.sourceType === 'CHANGE'),
    sources,
  });
  const copyChat = (later?: string) => ({
    catalog,
    members: people,
    messages: [
      msg(1, 0, 'Cho mình 1 mì cay bò, ít cay'),
      msg(2, 1, 'Mình giống Vũ'),
      ...(later ? [msg(3, 0, later)] : []),
    ],
  });
  const vu = line(0, 500, [5001], [{ messageId: 'm1', sourceType: 'REQUEST' }]);

  it('keeps a "giống X" copy that equals X\'s line from the referenced message', () => {
    const thao = line(
      1,
      500,
      [5001],
      [
        { messageId: 'm1', sourceType: 'REFERENCE' },
        { messageId: 'm2', sourceType: 'REQUEST' },
      ],
    );
    const fixed = reconcileExplicitRequests(copyChat(), { lines: [vu, thao], needsChoice: [] });
    expect(fixed.lines).toHaveLength(2);
    expect(fixed.needsChoice).toEqual([]);
  });

  it('adds the missing REFERENCE source to a verified copy', () => {
    const thao = line(1, 500, [5001], [{ messageId: 'm2', sourceType: 'REQUEST' }]);
    const fixed = reconcileExplicitRequests(copyChat(), { lines: [vu, thao], needsChoice: [] });
    expect(fixed.lines[1].sources).toEqual([
      { messageId: 'm1', sourceType: 'REFERENCE' },
      { messageId: 'm2', sourceType: 'REQUEST' },
    ]);
  });

  it('still asks when the copy differs from the referenced line', () => {
    const thao = line(
      1,
      500,
      [],
      [
        { messageId: 'm1', sourceType: 'REFERENCE' },
        { messageId: 'm2', sourceType: 'REQUEST' },
      ],
    );
    const fixed = reconcileExplicitRequests(copyChat(), { lines: [vu, thao], needsChoice: [] });
    expect(fixed.lines.map((entry) => entry.memberId)).toEqual([members[0]]);
    expect(fixed.needsChoice).toMatchObject([{ memberId: members[1], sourceMessageId: 'm2' }]);
  });

  it('still asks when the referenced member changed their order afterwards', () => {
    const changed = line(
      0,
      501,
      [5011],
      [
        { messageId: 'm1', sourceType: 'REQUEST' },
        { messageId: 'm3', sourceType: 'CHANGE' },
      ],
    );
    const thao = line(
      1,
      500,
      [5001],
      [
        { messageId: 'm1', sourceType: 'REFERENCE' },
        { messageId: 'm2', sourceType: 'REQUEST' },
      ],
    );
    const fixed = reconcileExplicitRequests(copyChat('Đổi mì cay bò sang mì cay gà'), {
      lines: [changed, thao],
      needsChoice: [],
    });
    expect(fixed.needsChoice).toMatchObject([{ memberId: members[1], sourceMessageId: 'm2' }]);
  });

  it('treats "bỏ X, lấy Y" as a replacement, not an unverified cancellation', () => {
    expect(classifyAction('À thôi bỏ trà đào, lấy trà tắc đi')).toBe('UPDATE');
    const data = {
      catalog,
      members: people,
      messages: [msg(1, 1, 'Cho mình mì gà với trà đào'), msg(2, 1, 'À thôi bỏ trà đào, lấy trà tắc đi')],
    };
    const output: Output = {
      lines: [
        line(1, 501, [], [{ messageId: 'm1', sourceType: 'REQUEST' }]),
        line(
          1,
          503,
          [],
          [
            { messageId: 'm1', sourceType: 'REQUEST' },
            { messageId: 'm2', sourceType: 'CHANGE' },
          ],
        ),
      ],
      needsChoice: [],
    };
    expect(reconcileExplicitRequests(data, output)).toEqual(output);
  });

  it('still asks about a bare cancellation it cannot attribute', () => {
    expect(classifyAction('Bỏ trà đào')).toBe('REMOVE');
  });
});
