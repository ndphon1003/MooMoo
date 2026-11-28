import { describe, expect, it, vi } from 'vitest';
import { notFound, privateRoute, route } from './http';

describe('route()', () => {
  it('sends returned data as JSON', async () => {
    const res = await route(() => ({ id: 'g1' }))();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 'g1' });
  });

  it('turns an HttpError into its status and code', async () => {
    const res = await route(() => {
      throw notFound('Group not found', 'group_not_found');
    })();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: 'group_not_found', message: 'Group not found' } });
  });

  it('fails closed when nested credentials are returned', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const key of [
        'password',
        'passwordHash',
        'password_hash',
        'JWT_SECRET',
        'DATABASE_URL',
        'DIRECT_URL',
        'AWS_ACCESS_KEY_ID',
        'secretAccessKey',
        'AWS_SESSION_TOKEN',
        'DEMO_PASSWORD',
        'DEMO_RESET_TOKEN',
        'githubToken',
      ]) {
        const result = { users: [{ id: 'u1', [key]: 'must-not-leak' }] };
        const plain = await route(() => result)();
        const wrapped = await route(() => Response.json(result, { status: 201 }))();
        for (const response of [plain, wrapped]) {
          expect(response.status).toBe(500);
          expect(await response.text()).not.toContain('must-not-leak');
        }
      }
      expect(JSON.stringify(log.mock.calls)).not.toContain('must-not-leak');
      expect(log).toHaveBeenCalledWith('[moomoo]', {
        event: 'http.route',
        category: 'unexpected',
        reason: 'credential_response',
      });
    } finally {
      log.mockRestore();
    }
  });

  it('never caches private responses, including errors', async () => {
    const success = await privateRoute(() => ({ id: 'g1' }))();
    const failure = await privateRoute(() => {
      throw notFound('Not found');
    })();
    for (const response of [success, failure]) {
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    }
  });

  it('hides unexpected errors behind a generic 500', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await route(() => {
      throw new Error('password=secret');
    })();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('secret');
    expect(log.mock.calls).toEqual([
      ['[moomoo]', { event: 'http.route', category: 'unexpected', reason: 'http_failure' }],
    ]);
    log.mockRestore();
  });
});
