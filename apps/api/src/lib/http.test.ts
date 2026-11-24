import { describe, expect, it, vi } from 'vitest';
import { notFound, route } from './http';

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

  it('hides unexpected errors behind a generic 500', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await route(() => {
      throw new Error('password=secret');
    })();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('secret');
    log.mockRestore();
  });
});
