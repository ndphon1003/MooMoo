import { describe, expect, it } from 'vitest';
import { normalizeOrderOutput } from './normalize';
import type { OrderInput } from './ai';

const an = '11111111-1111-4111-8111-111111111111';
const binh = '22222222-2222-4222-8222-222222222222';
const pate = '33333333-3333-4333-8333-333333333333';
const phin = '44444444-4444-4444-8444-444444444444';
const nho = '55555555-5555-4555-8555-555555555555';
const data: OrderInput = {
  catalog: [
    { id: pate, name: 'Pate', basePrice: '19000', options: [] },
    {
      id: phin,
      name: 'PhinDi',
      basePrice: '45000',
      options: [{ id: nho, name: 'Nhỏ', optionType: 'SIZE', additionalPrice: '0' }],
    },
  ],
  members: [
    { id: an, name: 'An' },
    { id: binh, name: 'Bình' },
  ],
  messages: [
    { id: 'm1', memberId: an, content: 'Cho mình 1 pate', createdAt: '2026-11-30T07:00:00Z' },
    { id: 'm2', memberId: binh, content: 'Bình 2 pate', createdAt: '2026-11-30T07:01:00Z' },
    { id: 'm3', memberId: an, content: 'Đổi pate thành 2 cái', createdAt: '2026-11-30T07:02:00Z' },
  ],
};

type Normalized = {
  lines: Record<string, unknown>[];
  needsChoice: Record<string, unknown>[];
  coverage?: Record<string, unknown>[];
};

describe('normalizeOrderOutput', () => {
  it('fills only values the input makes certain and drops extra fields', () => {
    const out = normalizeOrderOutput(
      {
        lines: [
          {
            menuItemId: pate,
            quantity: '2',
            note: '  ' + 'n'.repeat(600),
            sources: [
              { messageId: 'm1', sourceType: 'REQUEST', confidence: 1 },
              { messageId: 'm3', sourceType: 'CHANGE' },
            ],
            reasoning: 'extra',
          },
        ],
        needsChoice: [{ memberId: binh, sourceMessageId: 'm2', question: 'Món nào?' }],
        coverage: [{ messageId: 'm1', disposition: 'REPRESENTED' }],
        debug: true,
      },
      data,
      true,
    ) as Normalized;
    expect(out.lines[0]).toEqual({
      memberId: an,
      menuItemId: pate,
      quantity: 2,
      optionIds: [],
      note: 'n'.repeat(500),
      sources: [
        { messageId: 'm1', sourceType: 'REQUEST' },
        { messageId: 'm3', sourceType: 'CHANGE' },
      ],
      isChanged: true,
    });
    expect(out.needsChoice[0].candidateMenuItemIds).toEqual([]);
    expect(out.coverage?.[0].relatedMessageId).toBeNull();
    expect(out).not.toHaveProperty('debug');
  });

  it('leaves values it cannot know for validation to reject', () => {
    const out = normalizeOrderOutput(
      {
        lines: [
          // Two different senders: no single member.
          {
            menuItemId: pate,
            quantity: 1,
            optionIds: [],
            sources: [
              { messageId: 'm1', sourceType: 'REQUEST' },
              { messageId: 'm2', sourceType: 'REQUEST' },
            ],
            isChanged: false,
          },
          // The item has a size to choose, so missing optionIds does not mean "none".
          {
            memberId: an,
            menuItemId: phin,
            quantity: '1.5',
            sources: [{ messageId: 'm1', sourceType: 'REQUEST' }],
            isChanged: false,
          },
        ],
        needsChoice: [],
        coverage: [],
      },
      data,
    ) as Normalized;
    expect(out.lines[0].memberId).toBeUndefined();
    expect(out.lines[1].optionIds).toBeUndefined();
    expect(out.lines[1].quantity).toBe('1.5');
    expect(out).not.toHaveProperty('coverage');
  });
});
