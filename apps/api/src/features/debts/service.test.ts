import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getGroupDebts } from './service';

const { mockDb, getProfile } = vi.hoisted(() => ({
  mockDb: { groupMember: { findFirst: vi.fn() }, $queryRaw: vi.fn() },
  getProfile: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ db: mockDb }));
vi.mock('@/features/users', () => ({ getProfile }));
vi.mock('@/features/groups', () => ({ visibleGroup: { visible: true } }));

const groupId = '00000000-0000-4000-8000-000000000001';
const row = (payer: string, receiver: string, amount: bigint) => ({
  payer_id: payer,
  payer_user_id: `user-${payer}`,
  payer_name: payer,
  payer_avatar: null,
  receiver_id: receiver,
  receiver_user_id: `user-${receiver}`,
  receiver_name: receiver,
  receiver_avatar: null,
  amount,
});

beforeEach(() => {
  vi.resetAllMocks();
  getProfile.mockResolvedValue({ id: 'user-me' });
  mockDb.groupMember.findFirst.mockResolvedValue({ id: 'me' });
  mockDb.$queryRaw.mockResolvedValue([]);
});

describe('getGroupDebts', () => {
  it('returns zero balances when there are no outstanding debts', async () => {
    await expect(getGroupDebts('user-me', groupId)).resolves.toEqual({
      groupId,
      myMemberId: 'me',
      receivable: '0',
      payable: '0',
      debts: [],
    });
  });

  it('returns all pairs and totals only those involving the caller without losing VND precision', async () => {
    mockDb.$queryRaw.mockResolvedValue([
      row('vu', 'me', 110000n),
      row('me', 'thao', 45000n),
      row('vu', 'thao', 9007199254740993n),
    ]);
    const result = await getGroupDebts('user-me', groupId);
    expect(result.receivable).toBe('110000');
    expect(result.payable).toBe('45000');
    expect(result.debts[0]).toEqual({
      payer: { memberId: 'vu', userId: 'user-vu', displayName: 'vu', avatarKey: null },
      receiver: { memberId: 'me', userId: 'user-me', displayName: 'me', avatarKey: null },
      amount: '110000',
    });
    expect(result.debts[2].amount).toBe('9007199254740993');
  });

  it('requires active membership and does not query debts for an outsider', async () => {
    mockDb.groupMember.findFirst.mockResolvedValue(null);
    await expect(getGroupDebts('other', groupId)).rejects.toMatchObject({
      status: 404,
      code: 'group_not_found',
    });
    expect(mockDb.groupMember.findFirst).toHaveBeenCalledWith({
      where: { userId: 'other', groupId, status: 'ACTIVE', group: { visible: true } },
      select: { id: true },
    });
    expect(mockDb.$queryRaw).not.toHaveBeenCalled();
  });

  it('rejects malformed group IDs before querying the database', async () => {
    await expect(getGroupDebts('user-me', 'not-a-uuid')).rejects.toMatchObject({
      status: 404,
      code: 'group_not_found',
    });
    expect(mockDb.groupMember.findFirst).not.toHaveBeenCalled();
    expect(mockDb.$queryRaw).not.toHaveBeenCalled();
  });
});
