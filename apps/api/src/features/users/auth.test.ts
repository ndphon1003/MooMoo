import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPassword, issueToken, requireUserId, verifyPassword, verifyToken } from './auth';

const userId = '00000000-0000-4000-8000-000000000a01';

describe('JWT and password hashing', () => {
  beforeEach(() => vi.stubEnv('JWT_SECRET', 'test-only-secret-with-at-least-32-bytes'));
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('accepts signed bearer tokens and rejects tampering', () => {
    const { accessToken } = issueToken(userId);
    expect(verifyToken(accessToken)).toBe(userId);
    expect(
      requireUserId(new Request('http://localhost', { headers: { authorization: `Bearer ${accessToken}` } })),
    ).toBe(userId);
    const [header, payload, signature] = accessToken.split('.');
    expect(() => verifyToken(`${header}.${payload}A.${signature}`)).toThrow();
    expect(() => requireUserId(new Request('http://localhost'))).toThrow();
  });

  it('rejects expired tokens and missing secrets', () => {
    vi.useFakeTimers();
    const { accessToken } = issueToken(userId);
    vi.advanceTimersByTime(3600 * 1000);
    expect(() => verifyToken(accessToken)).toThrow();
    vi.stubEnv('JWT_SECRET', '');
    expect(() => issueToken(userId)).toThrow();
  });

  it('salts and verifies passwords, rejects legacy and incorrect hashes', async () => {
    const first = await hashPassword('password-example');
    expect(first).not.toBe(await hashPassword('password-example'));
    expect(await verifyPassword('password-example', first)).toBe(true);
    expect(await verifyPassword('wrong', first)).toBe(false);
    expect(await verifyPassword('password-example', 'invalid')).toBe(false);
  });
});
