import { describe, expect, it } from 'vitest';
import { createPlanInput, planStage } from './plans';

describe('plan inputs and stages', () => {
  it('normalizes the title and rejects client-controlled ownership or status', () => {
    expect(createPlanInput({ title: '  Ăn trưa  '.normalize('NFD') })).toEqual({ title: 'Ăn trưa' });
    for (const body of [
      {},
      { title: ' ' },
      { title: 'x'.repeat(101) },
      { title: 'A', buyerMemberId: 'other' },
      { title: 'A', createdByMemberId: 'other' },
      { title: 'A', status: 'COMPLETED' },
      { title: 'A', groupId: 'other' },
    ]) {
      expect(() => createPlanInput(body)).toThrow();
    }
  });

  it('derives the five stages without storing a duplicate status', () => {
    expect(planStage({ hasMenu: false })).toBe('NO_MENU');
    expect(planStage({ hasMenu: true })).toBe('ORDERING');
    expect(planStage({ hasMenu: true, orderStatus: 'DRAFT' })).toBe('ORDERING');
    expect(planStage({ hasMenu: true, orderStatus: 'CONFIRMED' })).toBe('ORDER_CONFIRMED');
    expect(planStage({ hasMenu: true, orderStatus: 'CONFIRMED', billStatus: 'DRAFT' })).toBe('BILL_ADDED');
    expect(planStage({ hasMenu: true, orderStatus: 'CONFIRMED', billStatus: 'CONFIRMED' })).toBe(
      'BILL_CONFIRMED',
    );
  });
});
