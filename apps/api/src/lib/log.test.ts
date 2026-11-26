import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { logFailure } from './log';

describe('allowlisted diagnostics', () => {
  it('logs only the known Prisma code and never exception text, metadata or stack', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const err = new Prisma.PrismaClientKnownRequestError('password=test-secret', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { passwordHash: 'secret-hash', token: 'secret-token' },
      });
      logFailure('demo.seed', err);
      expect(log.mock.calls).toEqual([
        ['[moomoo]', { event: 'demo.seed', category: 'unexpected', code: 'P2002' }],
      ]);
      log.mockClear();
      logFailure('http.route', Object.assign(new Error('secret'), { name: 'secret-token', code: 'secret' }));
      expect(log.mock.calls).toEqual([['[moomoo]', { event: 'http.route', category: 'unexpected' }]]);
    } finally {
      log.mockRestore();
    }
  });
});
