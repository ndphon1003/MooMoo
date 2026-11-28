import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listHomeTasks } from './service';

const { mockDb, mockPlans } = vi.hoisted(() => ({
  mockDb: { groupMember: { findMany: vi.fn() }, $queryRaw: vi.fn() },
  mockPlans: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ db: mockDb }));
vi.mock('@/features/groups', () => ({ activePlans: mockPlans, visibleGroup: {} }));

const lunch = { id: 'g-lunch', name: 'Hội ăn trưa' };
const project = { id: 'g-project', name: 'Team đồ án' };

function debt(group: string, payer: string, receiver: string, amount: number, name: string, extra = {}) {
  const counterpart = payer.startsWith('me') ? receiver : payer;
  return {
    group_id: group,
    payer_member_id: payer,
    receiver_member_id: receiver,
    net_amount: BigInt(amount),
    counterpart_member_id: counterpart,
    counterpart_user_id: `u-${counterpart}`,
    display_name: name,
    avatar_key: null,
    bill_count: 1,
    plan_titles: null,
    ...extra,
  };
}

function plan(groupId: string, id: string, title: string, stage: string) {
  return { id, groupId, title, stage, updatedAt: new Date() };
}

describe('home tasks (DS-02)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockDb.groupMember.findMany.mockResolvedValue([
      { id: 'me-lunch', group: lunch },
      { id: 'me-project', group: project },
    ]);
    mockDb.$queryRaw.mockResolvedValue([
      debt('g-project', 'me-project', 'lan', 45000, 'Lan', { plan_titles: ['Cafe làm đồ án'] }),
      debt('g-lunch', 'phon', 'me-lunch', 30000, 'Phôn'),
    ]);
    mockPlans.mockResolvedValue([
      plan('g-lunch', 'p1', 'Mì cay Sasin', 'NO_MENU'),
      plan('g-lunch', 'p2', 'Bánh mì', 'BILL_CONFIRMED'),
      plan('g-project', 'p3', 'Cafe làm đồ án', 'BILL_CONFIRMED'),
    ]);
  });

  it('lists who to remind, unfinished plans and who to pay, group by group', async () => {
    const tasks = await listHomeTasks('u-vu');
    expect(tasks).toEqual([
      {
        type: 'COLLECT',
        groupId: 'g-lunch',
        groupName: 'Hội ăn trưa',
        amount: '30000',
        counterpart: { memberId: 'phon', userId: 'u-phon', displayName: 'Phôn', avatarKey: null },
        billCount: 1,
        planTitles: [],
      },
      {
        type: 'PLAN',
        groupId: 'g-lunch',
        groupName: 'Hội ăn trưa',
        planId: 'p1',
        title: 'Mì cay Sasin',
        stage: 'NO_MENU',
      },
      {
        type: 'PAY',
        groupId: 'g-project',
        groupName: 'Team đồ án',
        amount: '45000',
        counterpart: { memberId: 'lan', userId: 'u-lan', displayName: 'Lan', avatarKey: null },
        billCount: 1,
        planTitles: ['Cafe làm đồ án'],
      },
    ]);
  });

  it('only reads the caller’s active memberships and their debts', async () => {
    await listHomeTasks('u-vu');
    expect(mockDb.groupMember.findMany.mock.calls[0][0].where).toMatchObject({
      userId: 'u-vu',
      status: 'ACTIVE',
    });
    expect(mockPlans).toHaveBeenCalledWith(['g-lunch', 'g-project']);
    const query = mockDb.$queryRaw.mock.calls[0][0];
    expect(query.sql).toContain('v_net_debts');
    expect(query.values).toContainEqual(['me-lunch', 'me-project']);
  });

  it('returns nothing for a member without groups, without querying debts', async () => {
    mockDb.groupMember.findMany.mockResolvedValue([]);
    expect(await listHomeTasks('u-new')).toEqual([]);
    expect(mockDb.$queryRaw).not.toHaveBeenCalled();
    expect(mockPlans).not.toHaveBeenCalled();
  });
});
