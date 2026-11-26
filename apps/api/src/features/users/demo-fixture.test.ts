import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDemo, seedDemo } from './demo-fixture';

const { mockDb } = vi.hoisted(() => ({
  mockDb: { $transaction: vi.fn(), $queryRaw: vi.fn(), $executeRaw: vi.fn() },
}));
vi.mock('@/lib/db', () => ({ db: mockDb }));

const credential = randomBytes(32).toString('hex');

describe('demo reset guards', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('DEMO_MODE', 'true');
    vi.stubEnv('DEMO_RESET_ENABLED', 'true');
    vi.stubEnv('DEMO_DATABASE_NAME', 'moomoo_demo_test');
    vi.stubEnv('DEMO_RESET_TOKEN', credential);
    mockDb.$transaction.mockImplementation(async (fn) => fn(mockDb));
  });
  afterEach(() => vi.unstubAllEnvs());

  it('denies absent and incorrect credentials before accessing the database', async () => {
    await expect(resetDemo(null)).rejects.toMatchObject({ status: 403 });
    await expect(resetDemo('not-the-admin-credential')).rejects.toMatchObject({ status: 403 });
    expect(mockDb.$transaction).not.toHaveBeenCalled();
  });

  it('fails closed if demo or reset mode is off', async () => {
    vi.stubEnv('DEMO_MODE', 'false');
    await expect(resetDemo(credential)).rejects.toMatchObject({ status: 404 });
    vi.stubEnv('DEMO_MODE', 'true');
    vi.stubEnv('DEMO_RESET_ENABLED', 'false');
    await expect(resetDemo(credential)).rejects.toMatchObject({ status: 404 });
    expect(mockDb.$transaction).not.toHaveBeenCalled();
  });

  it('does not lock or write to a wrongly connected database', async () => {
    mockDb.$queryRaw.mockResolvedValue([{ name: 'postgres' }]);
    await expect(resetDemo(credential)).rejects.toMatchObject({ status: 503, code: 'demo_configuration' });
    await expect(seedDemo('test-only-password')).rejects.toMatchObject({ status: 503 });
    expect(mockDb.$executeRaw).not.toHaveBeenCalled();
  });

  it('rejects using the signing secret as the administrator credential', async () => {
    vi.stubEnv('JWT_SECRET', credential);
    await expect(resetDemo(credential)).rejects.toMatchObject({ status: 503 });
    expect(mockDb.$transaction).not.toHaveBeenCalled();
  });
});
