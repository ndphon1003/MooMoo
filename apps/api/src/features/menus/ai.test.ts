import { afterEach, describe, expect, it, vi } from 'vitest';
import { readMenu } from './ai';

afterEach(() => vi.unstubAllEnvs());

describe('menu AI adapter', () => {
  it('provides deterministic mock output with size and topping', async () => {
    vi.stubEnv('AI_PROVIDER', 'mock');
    const result = await readMenu([]);
    expect(result.provider).toBe('mock');
    expect(result.items[0]).toMatchObject({
      basePrice: 35000,
      options: [
        { optionType: 'SIZE', additionalPrice: 10000 },
        { optionType: 'TOPPING', additionalPrice: 5000 },
      ],
    });
  });

  it('never silently falls back to mock for an unknown provider', async () => {
    vi.stubEnv('AI_PROVIDER', 'unknown');
    await expect(readMenu([])).rejects.toMatchObject({ code: 'ai_unavailable' });
  });
});
