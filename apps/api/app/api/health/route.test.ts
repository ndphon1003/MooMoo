import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

describe('GET /api/health', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('reports the active settings without leaking values', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://secret@db/moomoo');
    vi.stubEnv('STORAGE_DRIVER', 'local');
    vi.stubEnv('AI_PROVIDER', 'mock');
    const body = await GET().json();
    expect(body).toMatchObject({ ok: true, database: true, storage: 'local', ai: 'mock' });
    expect(JSON.stringify(body)).not.toContain('secret');
  });
});
