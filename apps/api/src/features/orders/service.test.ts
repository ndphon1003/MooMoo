import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  plan: { findUnique: vi.fn() },
  menu: { findFirst: vi.fn() },
  groupMember: { findMany: vi.fn() },
  planMessage: { findMany: vi.fn() },
  order: { create: vi.fn() },
  orderItem: { create: vi.fn() },
  queryRaw: vi.fn(),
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
        $queryRaw: mocks.queryRaw,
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

function setup() {
  mocks.plan.findUnique.mockResolvedValue({ id: planId, groupId, buyerMemberId: buyerId, status: 'ACTIVE' });
  mocks.requireGroupMember.mockResolvedValue({ id: buyerId });
  mocks.menu.findFirst.mockResolvedValue({
    items: [{ id: itemId, name: 'Mì bò', basePrice: 45000n, options: [] }],
  });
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
    const result = await generateOrder(buyerId, planId, { menuId });
    expect(result).toMatchObject({ testMode: true, persisted: false, subtotal: '90000' });
    expect(mocks.queryRaw).not.toHaveBeenCalled();
    expect(mocks.planMessage.findMany).not.toHaveBeenCalled();
    expect(mocks.order.create).not.toHaveBeenCalled();
    expect(mocks.orderItem.create).not.toHaveBeenCalled();
  });

  it('fails closed before reading chat when normal mode lacks consent', async () => {
    setup();
    vi.stubEnv('AI_ORDER_TEST_MODE', 'false');
    mocks.queryRaw.mockResolvedValue([{ allowed: null }]);
    await expect(generateOrder(buyerId, planId, { menuId })).rejects.toMatchObject({
      code: 'ai_consent_required',
    });
    expect(mocks.planMessage.findMany).not.toHaveBeenCalled();
    expect(mocks.order.create).not.toHaveBeenCalled();
  });

  it('rejects non-buyers even in test mode', async () => {
    setup();
    vi.stubEnv('AI_ORDER_TEST_MODE', 'true');
    mocks.requireGroupMember.mockResolvedValue({ id: otherId });
    await expect(generateOrder(otherId, planId, { menuId })).rejects.toMatchObject({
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
