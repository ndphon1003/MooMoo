import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  plan: { findUnique: vi.fn() },
  menu: { findMany: vi.fn() },
  groupMember: { findMany: vi.fn() },
  planMessage: { findMany: vi.fn() },
  order: { create: vi.fn() },
  orderItem: { create: vi.fn() },
  group: { findUnique: vi.fn() },
  requireGroupMember: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  db: {
    $transaction: (fn: (tx: unknown) => unknown) =>
      fn({
        plan: mocks.plan,
        menu: mocks.menu,
        groupMember: mocks.groupMember,
        planMessage: mocks.planMessage,
        order: mocks.order,
        orderItem: mocks.orderItem,
        group: mocks.group,
      }),
  },
}));
vi.mock('@/features/users', () => ({ requireGroupMember: mocks.requireGroupMember }));

import { generateOrder, validateResult } from './service';
import { fixtureChat } from './ai';

const planId = '00000000-0000-4000-8000-000000000001';
const menuId = '00000000-0000-4000-8000-000000000002';
const buyerId = '00000000-0000-4000-8000-000000000003';
const otherId = '00000000-0000-4000-8000-000000000004';
const itemId = '00000000-0000-4000-8000-000000000005';
const groupId = '00000000-0000-4000-8000-000000000006';
const secondMenuId = '00000000-0000-4000-8000-000000000007';
const secondItemId = '00000000-0000-4000-8000-000000000008';

function setup() {
  mocks.plan.findUnique.mockResolvedValue({ id: planId, groupId, buyerMemberId: buyerId, status: 'ACTIVE' });
  mocks.requireGroupMember.mockResolvedValue({ id: buyerId });
  mocks.menu.findMany.mockResolvedValue([
    {
      id: menuId,
      merchantName: 'Quán mẫu',
      items: [{ id: itemId, name: 'Mì bò', basePrice: 45000n, options: [] }],
    },
    {
      id: secondMenuId,
      merchantName: 'Quán mẫu',
      items: [{ id: secondItemId, name: 'Mì gà', basePrice: 35000n, options: [] }],
    },
  ]);
  mocks.groupMember.findMany.mockResolvedValue([
    { id: buyerId, user: { displayName: 'Buyer' } },
    { id: otherId, user: { displayName: 'Other' } },
  ]);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe('order dry run and consent', () => {
  it('previews fixture chat without reading or writing plan messages or orders', async () => {
    setup();
    vi.stubEnv('AI_ORDER_TEST_MODE', 'true');
    vi.stubEnv('AI_PROVIDER', 'mock');
    const result = await generateOrder(buyerId, planId);
    expect(result).toMatchObject({
      testMode: true,
      persisted: false,
      menuIds: [menuId, secondMenuId],
      subtotal: '80000',
      lines: expect.arrayContaining([
        expect.objectContaining({ memberId: buyerId, menuItemId: secondItemId, unitPrice: '35000' }),
        expect.objectContaining({ memberId: otherId, menuItemId: itemId, unitPrice: '45000' }),
      ]),
    });
    expect(mocks.menu.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { planId, processingStatus: 'READY' } }),
    );
    expect(mocks.group.findUnique).not.toHaveBeenCalled();
    expect(mocks.planMessage.findMany).not.toHaveBeenCalled();
    expect(mocks.order.create).not.toHaveBeenCalled();
    expect(mocks.orderItem.create).not.toHaveBeenCalled();
  });

  it('rejects the obsolete menu selection instead of silently ignoring it', async () => {
    setup();
    vi.stubEnv('AI_ORDER_TEST_MODE', 'true');
    await expect(generateOrder(buyerId, planId, { menuId })).rejects.toMatchObject({ status: 400 });
    expect(mocks.menu.findMany).not.toHaveBeenCalled();
  });

  it('fails closed before reading chat when normal mode lacks consent', async () => {
    setup();
    vi.stubEnv('AI_ORDER_TEST_MODE', 'false');
    mocks.group.findUnique.mockResolvedValue({ aiConsent: false });
    await expect(generateOrder(buyerId, planId)).rejects.toMatchObject({
      code: 'ai_consent_required',
    });
    expect(mocks.planMessage.findMany).not.toHaveBeenCalled();
    expect(mocks.order.create).not.toHaveBeenCalled();
  });

  it('rejects non-buyers even in test mode', async () => {
    setup();
    vi.stubEnv('AI_ORDER_TEST_MODE', 'true');
    mocks.requireGroupMember.mockResolvedValue({ id: otherId });
    await expect(generateOrder(otherId, planId)).rejects.toMatchObject({
      code: 'buyer_required',
    });
  });

  it('rejects synthetic source IDs not present in the input', () => {
    const data = fixtureChat([{ id: itemId, name: 'Mì bò', basePrice: '45000', options: [] }], [buyerId]);
    expect(() =>
      validateResult(data, {
        lines: [
          {
            memberId: buyerId,
            menuItemId: itemId,
            optionIds: [],
            quantity: 1,
            isChanged: false,
            sources: [{ messageId: 'untrusted', sourceType: 'REQUEST' }],
          },
        ],
        needsChoice: [],
      }),
    ).toThrow('Invalid source message');
  });
});
