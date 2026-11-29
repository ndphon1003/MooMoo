import { beforeEach, describe, expect, it, vi } from 'vitest';
import { leaveGroup } from './leave';

const { mockDb, getProfile } = vi.hoisted(() => ({
  mockDb: {
    $transaction: vi.fn(),
    $queryRawUnsafe: vi.fn(),
    groupMember: { findFirst: vi.fn(), update: vi.fn() },
    plan: { updateMany: vi.fn() },
    bill: { findFirst: vi.fn() },
    orderItem: { findMany: vi.fn() },
  },
  getProfile: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ db: mockDb }));
vi.mock('@/features/users', () => ({ getProfile }));

const groupId = '00000000-0000-4000-8000-000000000001';

beforeEach(() => {
  vi.resetAllMocks();
  mockDb.$transaction.mockImplementation(async (callback) => callback(mockDb));
  mockDb.bill.findFirst.mockResolvedValue(null);
  mockDb.orderItem.findMany.mockResolvedValue([]);
  getProfile.mockResolvedValue({ id: 'user' });
  mockDb.$queryRawUnsafe.mockResolvedValue([{ receivable_amount: 0n, payable_amount: 0n }]);
  mockDb.groupMember.findFirst.mockResolvedValueOnce({ id: 'member-id', role: 'MEMBER', status: 'ACTIVE' });
  mockDb.groupMember.findFirst.mockResolvedValue({ id: 'successor-id' });
});

describe('leaveGroup', () => {
  it('keeps membership active and returns both balances if money is owed', async () => {
    mockDb.$queryRawUnsafe.mockResolvedValue([{ receivable_amount: 45000n, payable_amount: 30000n }]);
    await expect(leaveGroup('user', groupId)).resolves.toEqual({
      left: false,
      receivable: '45000',
      payable: '30000',
    });
    expect(mockDb.groupMember.update).not.toHaveBeenCalled();
    expect(mockDb.plan.updateMany).not.toHaveBeenCalled();
  });

  it('transfers ownership and active buyer duties before marking the member left', async () => {
    mockDb.groupMember.findFirst.mockReset();
    mockDb.groupMember.findFirst.mockResolvedValueOnce({ id: 'member-id', role: 'OWNER', status: 'ACTIVE' });
    mockDb.groupMember.findFirst.mockResolvedValue({ id: 'successor-id' });
    await expect(leaveGroup('user', groupId)).resolves.toEqual({ left: true });
    expect(mockDb.groupMember.update).toHaveBeenCalledWith({
      where: { id: 'successor-id' },
      data: { role: 'OWNER' },
    });
    expect(mockDb.plan.updateMany).toHaveBeenCalledWith({
      where: { groupId, buyerMemberId: 'member-id', status: 'ACTIVE' },
      data: { buyerMemberId: 'successor-id' },
    });
    expect(mockDb.groupMember.update).toHaveBeenCalledWith({
      where: { id: 'member-id' },
      data: { status: 'LEFT', leftAt: expect.any(Date) },
    });
  });

  it('rejects a missing balance rather than allowing a departure', async () => {
    mockDb.$queryRawUnsafe.mockResolvedValue([]);
    await expect(leaveGroup('user', groupId)).rejects.toMatchObject({ code: 'balance_unavailable' });
    expect(mockDb.groupMember.update).not.toHaveBeenCalled();
  });

  it('keeps history when the last member leaves', async () => {
    mockDb.groupMember.findFirst.mockReset();
    mockDb.groupMember.findFirst.mockResolvedValueOnce({ id: 'member-id', role: 'OWNER', status: 'ACTIVE' });
    mockDb.groupMember.findFirst.mockResolvedValue(null);
    await expect(leaveGroup('user', groupId)).resolves.toEqual({ left: true });
    expect(mockDb.plan.updateMany).not.toHaveBeenCalled();
    expect(mockDb.groupMember.update).toHaveBeenCalledTimes(1);
  });

  it('does not allow a nonmember to leave', async () => {
    mockDb.groupMember.findFirst.mockReset();
    mockDb.groupMember.findFirst.mockResolvedValue(null);
    await expect(leaveGroup('user', groupId)).rejects.toMatchObject({ code: 'group_not_found' });
    expect(mockDb.$queryRawUnsafe).not.toHaveBeenCalled();
  });
  it('treats retry after a successful departure as success', async () => {
    mockDb.groupMember.findFirst.mockReset();
    mockDb.groupMember.findFirst.mockResolvedValue({ id: 'member-id', status: 'LEFT' });
    await expect(leaveGroup('user', groupId)).resolves.toEqual({ left: true });
    expect(mockDb.$queryRawUnsafe).not.toHaveBeenCalled();
    expect(mockDb.groupMember.update).not.toHaveBeenCalled();
  });
});
