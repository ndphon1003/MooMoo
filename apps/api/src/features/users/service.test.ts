import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPassword } from './auth';
import { loginInput, profileInput } from './schema';
import { getWallet, login, register, requireGroupMember, updateProfile } from './service';

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    user: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    wallet: { findUnique: vi.fn() },
    groupMember: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
}));
vi.mock('@/lib/db', () => ({ db: mockDb }));

const user = {
  id: '00000000-0000-4000-8000-000000000b01',
  displayName: 'Test',
  phoneNumber: '+84911111111',
};

describe('users service', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('JWT_SECRET', 'test-only-secret-with-at-least-32-bytes');
    mockDb.$transaction.mockImplementation(async (fn) => fn(mockDb));
    mockDb.user.findUnique.mockResolvedValue(user);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('registers a user without creating a second wallet', async () => {
    mockDb.user.create.mockResolvedValue(user);
    const result = await register({ ...user, password: 'long-test-password', id: undefined }).catch(() => null);
    expect(result).toBeNull(); // Unknown fields are rejected.
    const created = await register({
      displayName: user.displayName,
      phoneNumber: user.phoneNumber,
      password: 'long-test-password',
    });
    expect(created?.accessToken).toBeTruthy();
    expect(mockDb.user.create.mock.calls[0][0].data.passwordHash).toMatch(/^scrypt:/);
    expect(mockDb.user.create.mock.calls[0][0].data.wallet).toBeUndefined();
  });

  it('logs in without returning password hashes', async () => {
    mockDb.user.findUnique.mockResolvedValue({
      ...user,
      passwordHash: await hashPassword('long-test-password'),
    });
    const result = await login({ phoneNumber: user.phoneNumber, password: 'long-test-password' });
    expect(result.user).not.toHaveProperty('passwordHash');
    await expect(login({ phoneNumber: user.phoneNumber, password: 'bad' })).rejects.toMatchObject({
      status: 401,
    });
  });

  it('updates only allowed profile fields', async () => {
    mockDb.user.update.mockResolvedValue({ ...user, displayName: 'New' });
    await expect(updateProfile(user.id, { balance: 100 })).rejects.toMatchObject({ status: 400 });
    await updateProfile(user.id, { displayName: ' New ' });
    expect(mockDb.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: user.id }, data: { displayName: 'New' } }),
    );
  });

  it('returns only the authenticated user wallet and serializes bigint exactly', async () => {
    mockDb.wallet.findUnique.mockResolvedValue({ id: 'wallet', balance: 9007199254740993n, mode: 'SIMULATED' });
    expect(await getWallet(user.id)).toMatchObject({ balance: '9007199254740993', currency: 'VND' });
    expect(mockDb.wallet.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: user.id } }),
    );
  });

  it('rejects inactive group membership', async () => {
    mockDb.groupMember.findUnique.mockResolvedValue({ status: 'LEFT' });
    await expect(requireGroupMember(user.id, user.id)).rejects.toMatchObject({ status: 403 });
  });

  it('normalizes phones and rejects invalid dates', () => {
    expect(loginInput({ phoneNumber: '0911111111', password: 'x' }).phoneNumber).toBe('+84911111111');
    expect(() => profileInput({ dateOfBirth: '2025-02-30' })).toThrow();
  });
});
