import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildOrder, fixtureChat } from './ai';
import { priceItem } from './pricing';

const ids = [
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000003',
  '00000000-0000-4000-8000-000000000004',
];
const catalog = [
  { id: ids[0], name: 'Mì bò', basePrice: '55000', options: [] },
  { id: ids[1], name: 'Mì gà', basePrice: '45000', options: [] },
];

afterEach(() => vi.unstubAllEnvs());

describe('order fixture', () => {
  it('matches four members, reference, quantity and changed order', async () => {
    vi.stubEnv('AI_PROVIDER', 'mock');
    const data = fixtureChat(catalog, ids);
    const { output } = await buildOrder(data);
    expect(output.lines).toHaveLength(4);
    expect(output.lines.find((line) => line.memberId === ids[0])).toMatchObject({
      menuItemId: ids[1],
      isChanged: true,
    });
    expect(output.lines.find((line) => line.memberId === ids[1])?.menuItemId).toBe(ids[0]);
    expect(output.lines.find((line) => line.memberId === ids[2])?.quantity).toBe(2);
  });

  it('uses database prices and rejects foreign options', () => {
    const line = { memberId: ids[0], menuItemId: ids[0], quantity: 2, optionIds: [] };
    expect(priceItem(line, catalog, ids).unitPrice).toBe(55000n);
    expect(() => priceItem({ ...line, optionIds: [ids[3]] }, catalog, ids)).toThrow();
  });
});
