import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertCredentialFree } from './credential-guard';
import { buildOrder } from './ai';
import { parseOutput } from './schema';

afterEach(() => vi.unstubAllEnvs());

describe('order credentials', () => {
  it('blocks configured secrets without echoing them', () => {
    const sentinel = 'synthetic-test-only-secret-value';
    vi.stubEnv('JWT_SECRET', sentinel);
    try {
      assertCredentialFree({ content: 'message ' + sentinel });
      throw new Error('Expected rejection');
    } catch (error) {
      expect(error).toMatchObject({ code: 'sensitive_order_data' });
      expect(String(error)).not.toContain(sentinel);
    }
  });

  it('blocks credential fields and common pasted credential formats', () => {
    expect(() => assertCredentialFree({ password: 'short' })).toThrow('Remove sensitive data');
    expect(() => assertCredentialFree('postgresql://fake:example-only@localhost/db')).toThrow();
    expect(() => assertCredentialFree('Bearer ' + 'example-only-token')).toThrow();
    expect(() => assertCredentialFree('api_key=' + 'example-only')).toThrow();
  });

  it('blocks credentials before provider execution and before AI output validation', async () => {
    vi.stubEnv('AI_PROVIDER', 'mock');
    vi.stubEnv('DEMO_PASSWORD', 'synthetic-demo-password-value');
    await expect(
      buildOrder({
        catalog: [],
        members: [],
        messages: [
          { id: 'test', memberId: 'test', content: 'synthetic-demo-password-value', createdAt: 'test' },
        ],
      }),
    ).rejects.toMatchObject({ code: 'sensitive_order_data' });
    expect(() => parseOutput({ lines: [], needsChoice: [], password: 'test' })).toThrow(
      'Remove sensitive data',
    );
  });

  it('allows ordinary order data', () => {
    expect(() => assertCredentialFree({ note: 'Mì cay bò cấp 1', unitPrice: '45000' })).not.toThrow();
  });
});
