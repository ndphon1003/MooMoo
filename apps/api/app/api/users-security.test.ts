import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPassword, issueToken } from '../../src/features/users/auth';
import { POST as register } from './auth/register/route';
import { POST as login } from './auth/login/route';
import { GET as demoAccounts } from './auth/demo-accounts/route';
import { GET as profile, PATCH as patch } from './users/me/route';
import { GET as wallet } from './users/me/wallet/route';

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    user: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    wallet: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
}));
vi.mock('@/lib/db', () => ({ db: mockDb }));

const password = 'test-only-password-123';
const user = {
  id: '00000000-0000-4000-8000-000000000a01',
  displayName: 'Demo',
  phoneNumber: '+10000000001',
};
const newUser = { ...user, phoneNumber: '+84911111111' };

function request(method: string, body?: unknown, token?: string) {
  return new Request('http://localhost/api/test', {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe('credential-free user API responses', () => {
  let passwordHash: string;
  let token: string;

  beforeEach(async () => {
    vi.resetAllMocks();
    vi.stubEnv('JWT_SECRET', 'test-only-secret-with-at-least-32-bytes');
    vi.stubEnv('DEMO_MODE', 'true');
    passwordHash = await hashPassword(password);
    token = issueToken(user.id).accessToken;
    // Deliberately return over-fetched credentials to test the response boundary.
    const unsafeUser = { ...user, password, passwordHash, password_hash: passwordHash };
    mockDb.user.findUnique.mockResolvedValue(unsafeUser);
    mockDb.user.findMany.mockResolvedValue([unsafeUser]);
    mockDb.user.create.mockResolvedValue({ ...unsafeUser, ...newUser });
    mockDb.user.update.mockResolvedValue(unsafeUser);
    mockDb.wallet.findUnique.mockResolvedValue({
      id: 'wallet',
      balance: 0n,
      phoneNumber: user.phoneNumber,
      mode: 'SIMULATED',
      status: 'ACTIVE',
      passwordHash,
    });
    mockDb.$transaction.mockImplementation(async (fn) => fn(mockDb));
  });

  afterEach(() => vi.unstubAllEnvs());

  async function assertSafe(response: Response, status: number) {
    expect(response.status).toBe(status);
    const raw = await response.text();
    expect(raw).not.toMatch(/"(password|passwordHash|password_hash)"\s*:/);
    expect(raw).not.toContain(password);
    expect(raw).not.toContain(passwordHash);
    return JSON.parse(raw);
  }

  it('register and login return no credentials, including inside JWT claims', async () => {
    const registered = await assertSafe(
      await register(request('POST', { displayName: 'New', phoneNumber: newUser.phoneNumber, password })),
      201,
    );
    const loggedIn = await assertSafe(
      await login(request('POST', { phoneNumber: user.phoneNumber, password })),
      200,
    );
    for (const result of [registered, loggedIn]) {
      const claims = JSON.parse(Buffer.from(result.accessToken.split('.')[1], 'base64url').toString('utf8'));
      expect(Object.keys(claims).sort()).toEqual(['aud', 'exp', 'iat', 'iss', 'sub']);
      expect(JSON.stringify(claims)).not.toContain(password);
      expect(JSON.stringify(claims)).not.toContain(passwordHash);
    }
  });

  it('profile, profile update, wallet and demo accounts omit credentials', async () => {
    await assertSafe(await profile(request('GET', undefined, token)), 200);
    await assertSafe(await patch(request('PATCH', { displayName: 'Updated' }, token)), 200);
    await assertSafe(await wallet(request('GET', undefined, token)), 200);
    await assertSafe(await demoAccounts(), 200);
  });

  it('failed login and invalid profile updates never echo credentials', async () => {
    await assertSafe(await login(request('POST', { phoneNumber: user.phoneNumber, password: 'wrong' })), 401);
    await assertSafe(await patch(request('PATCH', { password, passwordHash }, token)), 400);
    await assertSafe(await profile(request('GET')), 401);
  });
});
