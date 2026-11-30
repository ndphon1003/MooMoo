import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getGroup, planProgress } from './detail';

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    user: { findUnique: vi.fn() },
    groupMember: { findFirst: vi.fn(), findMany: vi.fn() },
    plan: { findMany: vi.fn() },
    bill: { findMany: vi.fn(), groupBy: vi.fn() },
    menu: { groupBy: vi.fn() },
    planMenuImage: { groupBy: vi.fn() },
    order: { groupBy: vi.fn() },
    paymentRequest: { groupBy: vi.fn() },
    planMessage: { groupBy: vi.fn() },
    paymentTransaction: { findMany: vi.fn() },
    paymentReminder: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));
vi.mock('@/lib/db', () => ({ db: mockDb }));

const groupId = '00000000-0000-4000-8000-0000000000a1';
const me = { id: '00000000-0000-4000-8000-000000000b01', displayName: 'Vũ', phoneNumber: '+84911111111' };
const at = (hhmm: string) => new Date(`2026-11-25T${hhmm}:00Z`);

function person(memberId: string, userId: string, displayName: string) {
  return { id: memberId, role: 'MEMBER', userId, user: { displayName, avatarKey: null } };
}
const phon = person('m-phon', 'u-phon', 'Phôn');
const thao = person('m-thao', 'u-thao', 'Thảo');
const vu = { ...person('m-vu', me.id, 'Vũ'), role: 'OWNER' };

function plan(id: string, title: string, created: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    title,
    status: 'ACTIVE',
    createdAt: at(created),
    updatedAt: at(created),
    _count: { messages: 0 },
    messages: [],
    menus: [],
    orders: [],
    bills: [],
    createdBy: phon,
    ...extra,
  };
}

describe('group detail', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockDb.user.findUnique.mockResolvedValue(me);
    mockDb.groupMember.findFirst.mockResolvedValue({
      id: 'm-vu',
      role: 'OWNER',
      group: {
        id: groupId,
        name: 'Hội ăn trưa',
        description: null,
        avatarKey: null,
        aiConsent: false,
        createdAt: at('08:00'),
        createdById: me.id,
        members: [vu, phon, thao],
      },
    });
    mockDb.groupMember.findMany.mockResolvedValue([]);
    mockDb.plan.findMany.mockResolvedValue([]);
    for (const model of [
      mockDb.bill,
      mockDb.menu,
      mockDb.planMenuImage,
      mockDb.order,
      mockDb.paymentRequest,
      mockDb.planMessage,
    ]) {
      model.groupBy.mockResolvedValue([]);
    }
    mockDb.bill.findMany.mockResolvedValue([]);
    mockDb.paymentTransaction.findMany.mockResolvedValue([]);
    mockDb.paymentReminder.findMany.mockResolvedValue([]);
    mockDb.$queryRaw.mockResolvedValue([]);
  });

  it('fills the last bar step only when a confirmed bill is paid off', () => {
    expect(planProgress({ status: 'ACTIVE', stage: 'NO_MENU', outstanding: 0n })).toEqual({
      paidOff: false,
      progress: 0,
    });
    expect(planProgress({ status: 'ACTIVE', stage: 'BILL_ADDED', outstanding: 0n })).toEqual({
      paidOff: false,
      progress: 3,
    });
    expect(planProgress({ status: 'ACTIVE', stage: 'BILL_CONFIRMED', outstanding: 30000n })).toEqual({
      paidOff: false,
      progress: 4,
    });
    expect(planProgress({ status: 'ACTIVE', stage: 'BILL_CONFIRMED', outstanding: 0n })).toEqual({
      paidOff: true,
      progress: 5,
    });
    expect(planProgress({ status: 'COMPLETED', stage: 'ORDERING', outstanding: 0n })).toEqual({
      paidOff: true,
      progress: 5,
    });
  });

  it('returns 404 for a malformed id or a group the user is not in', async () => {
    await expect(getGroup(me.id, 'nope')).rejects.toMatchObject({ status: 404, code: 'group_not_found' });
    expect(mockDb.groupMember.findFirst).not.toHaveBeenCalled();

    mockDb.groupMember.findFirst.mockResolvedValue(null);
    await expect(getGroup(me.id, groupId)).rejects.toMatchObject({ status: 404, code: 'group_not_found' });
    const query = mockDb.groupMember.findFirst.mock.calls[0][0];
    expect(query.where).toMatchObject({ userId: me.id, groupId, status: 'ACTIVE' });
    expect(query.where.group.OR).toEqual([
      { demoFixtureRun: null },
      { demoFixtureRun: { archivedAt: null } },
    ]);
  });

  it('returns members, my balance and an empty group without plans or activity besides its creation', async () => {
    const group = await getGroup(me.id, groupId);
    expect(group).toMatchObject({
      name: 'Hội ăn trưa',
      role: 'OWNER',
      myMemberId: 'm-vu',
      memberCount: 3,
      members: [{ displayName: 'Vũ' }, { displayName: 'Phôn' }, { displayName: 'Thảo' }],
      memberDebts: {},
      receivable: '0',
      payable: '0',
      settled: false,
      unreadCount: 0,
      lastMessage: null,
      plans: [],
    });
    expect(group.activity).toEqual([
      {
        id: `group:${groupId}`,
        type: 'GROUP_CREATED',
        at: at('08:00'),
        actor: { memberId: 'm-vu', userId: me.id, displayName: 'Vũ', avatarKey: null },
        counterpart: null,
        amount: null,
        planTitle: null,
      },
    ]);
  });

  it('lists plans by latest activity with their stage, and merges activity newest first', async () => {
    mockDb.planMessage.groupBy.mockResolvedValue([{ planId: 'p-mi-cay', _max: { createdAt: at('11:41') } }]);
    mockDb.menu.groupBy.mockResolvedValue([{ planId: 'p-mi-cay', _max: { updatedAt: at('11:42') } }]);
    mockDb.plan.findMany.mockImplementation(async (query: { select: Record<string, unknown> }) =>
      'createdBy' in query.select
        ? [plan('p-banh-mi', 'Bánh mì sáng thứ 3', '09:00'), plan('p-mi-cay', 'Mì cay Sasin', '10:00')]
        : [
            plan('p-banh-mi', 'Bánh mì sáng thứ 3', '09:00', {
              _count: { messages: 1 },
              messages: [{ createdAt: at('09:05') }],
              menus: [{ id: 'menu' }],
              orders: [{ status: 'CONFIRMED', items: [] }],
              bills: [{ status: 'CONFIRMED' }],
            }),
            plan('p-mi-cay', 'Mì cay Sasin', '10:00', {
              _count: { messages: 8 },
              messages: [{ createdAt: at('11:41') }],
            }),
          ],
    );
    mockDb.$queryRaw.mockImplementation(async (query: { sql: string }) => {
      if (query.sql.includes('v_net_debts')) {
        return [
          { other_id: 'm-phon', amount: 45000n },
          { other_id: 'm-thao', amount: -15000n },
        ];
      }
      if (query.sql.includes('v_outstanding_debts')) return [{ plan_id: 'p-banh-mi', amount: 30000n }];
      if (query.sql.includes('v_user_balances')) {
        return [{ group_id: groupId, receivable_amount: 45000n, payable_amount: 15000n }];
      }
      if (query.sql.includes('COUNT(m.id)')) return [{ group_id: groupId, unread: 2 }];
      if (query.sql.includes('FROM bills')) return [{ group_id: groupId }];
      return [
        {
          group_id: groupId,
          type: 'USER',
          content: 'Ok để mình tạo plan',
          created_at: at('11:25'),
          sender_name: 'Phôn',
        },
      ];
    });
    mockDb.bill.findMany.mockResolvedValue([
      {
        id: 'b1',
        totalAmount: 90000n,
        confirmedAt: at('09:30'),
        confirmedBy: phon,
        plan: { title: 'Bánh mì sáng thứ 3' },
      },
    ]);
    mockDb.paymentTransaction.findMany.mockResolvedValue([
      {
        id: 't1',
        amount: 30000n,
        paidAt: at('09:45'),
        createdAt: at('09:44'),
        payer: thao,
        receiver: phon,
        paymentRequest: null,
        settlements: [{ billSplit: { bill: { plan: { title: 'Bánh mì sáng thứ 3' } } } }],
      },
    ]);
    mockDb.paymentReminder.findMany.mockResolvedValue([
      { id: 'r1', createdAt: at('10:30'), sender: vu, recipient: phon, paymentRequest: null },
    ]);
    // Thảo joined by invite link after the group was created (GR-03).
    mockDb.groupMember.findMany.mockResolvedValue([{ ...thao, joinedAt: at('08:30') }]);

    const group = await getGroup(me.id, groupId);
    // An undone manual confirmation (all settlements reversed) is not listed as a payment.
    expect(mockDb.paymentTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          settlements: { some: { type: { not: 'REVERSAL' }, reversedBy: null } },
        }),
      }),
    );
    expect(group).toMatchObject({
      memberDebts: { 'm-phon': '45000', 'm-thao': '-15000' },
      receivable: '45000',
      payable: '15000',
      unreadCount: 2,
      lastMessage: { senderName: 'Phôn', content: 'Ok để mình tạo plan' },
    });
    expect(group.plans).toMatchObject([
      {
        id: 'p-mi-cay',
        stage: 'NO_MENU',
        paidOff: false,
        progress: 0,
        messageCount: 8,
        lastMessageAt: at('11:41'),
        lastActivityAt: at('11:42'),
      },
      {
        id: 'p-banh-mi',
        stage: 'BILL_CONFIRMED',
        paidOff: false,
        progress: 4,
        messageCount: 1,
        lastMessageAt: at('09:05'),
      },
    ]);
    expect(group.activity.map((a) => a.type)).toEqual([
      'REMINDER',
      'PLAN_CREATED',
      'PAYMENT',
      'BILL_CONFIRMED',
      'PLAN_CREATED',
      'MEMBER_JOINED',
      'GROUP_CREATED',
    ]);
    expect(group.activity[5]).toMatchObject({ actor: { displayName: 'Thảo' }, at: at('08:30') });
    expect(mockDb.groupMember.findMany.mock.calls[0][0].where).toEqual({
      groupId,
      status: 'ACTIVE',
      joinedAt: { gt: at('08:00') },
    });
    expect(group.activity[2]).toMatchObject({
      actor: { displayName: 'Thảo' },
      counterpart: { displayName: 'Phôn' },
      amount: '30000',
      planTitle: 'Bánh mì sáng thứ 3',
      at: at('09:45'),
    });
    expect(group.activity[3]).toMatchObject({ actor: { displayName: 'Phôn' }, amount: '90000' });
    // Cancelled plans stay hidden.
    expect(mockDb.plan.findMany.mock.calls[0][0].where).toEqual({ groupId, status: { not: 'CANCELLED' } });
  });
});
