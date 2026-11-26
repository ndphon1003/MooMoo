import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMemberProfile, resolveRecipientWallet } from './service';

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    user: { findUnique: vi.fn() },
    groupMember: { findUnique: vi.fn(), findFirst: vi.fn() },
    demoFixtureRun: { findUnique: vi.fn() },
  },
}));
vi.mock('@/lib/db', () => ({ db: mockDb }));

const actor = '00000000-0000-4000-8000-000000000d01';
const group = '00000000-0000-4000-8000-000000000d02';
const member = '00000000-0000-4000-8000-000000000d03';
const user = {
  id: '00000000-0000-4000-8000-000000000d04',
  displayName: 'Updated recipient',
  avatarKey: 'initial:R',
  phoneNumber: '+84911111111',
  wallet: {
    id: '00000000-0000-4000-8000-000000000d05',
    phoneNumber: '+84911111111',
    mode: 'SIMULATED',
    status: 'ACTIVE',
  },
};

describe('group recipient mapping', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockDb.user.findUnique.mockResolvedValue({ id: actor, phoneNumber: '+84922222222' });
    mockDb.groupMember.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    mockDb.demoFixtureRun.findUnique.mockResolvedValue(null);
    mockDb.groupMember.findFirst.mockResolvedValue({ id: member, user });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('takes identity and wallet number exclusively from the in-group database relation', async () => {
    expect(await resolveRecipientWallet(actor, group, member)).toEqual({
      memberId: member,
      userId: user.id,
      displayName: user.displayName,
      avatarKey: user.avatarKey,
      walletId: user.wallet.id,
      phoneNumber: user.wallet.phoneNumber,
      mode: 'SIMULATED',
      walletMode: 'simulated',
    });
    expect(mockDb.groupMember.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: member, groupId: group, status: 'ACTIVE' } }),
    );
  });

  it('rejects a nonmember and an archived fixture even if the member was reactivated', async () => {
    mockDb.groupMember.findUnique.mockResolvedValue(null);
    await expect(resolveRecipientWallet(actor, group, member)).rejects.toMatchObject({ status: 403 });
    mockDb.groupMember.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    mockDb.demoFixtureRun.findUnique.mockResolvedValue({ archivedAt: new Date() });
    await expect(resolveRecipientWallet(actor, group, member)).rejects.toMatchObject({ status: 403 });
    expect(mockDb.groupMember.findFirst).not.toHaveBeenCalled();
  });

  it('rejects absent, inactive, or mismatched wallets', async () => {
    const wallets = [
      null,
      { ...user.wallet, status: 'INACTIVE' },
      { ...user.wallet, phoneNumber: '+84933333333' },
    ];
    for (const wallet of wallets) {
      mockDb.groupMember.findFirst.mockResolvedValue({ id: member, user: { ...user, wallet } });
      await expect(resolveRecipientWallet(actor, group, member)).rejects.toMatchObject({
        code: 'wallet_unavailable',
      });
    }
    mockDb.groupMember.findFirst.mockResolvedValue(null);
    await expect(resolveRecipientWallet(actor, group, member)).rejects.toMatchObject({ status: 404 });
  });

  it('returns only the live public identity for historical member display', async () => {
    expect(await getMemberProfile(actor, group, member)).toEqual({
      memberId: member,
      userId: user.id,
      displayName: user.displayName,
      avatarKey: user.avatarKey,
    });
    expect(mockDb.groupMember.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: member, groupId: group } }),
    );
  });
});
