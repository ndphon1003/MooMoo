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

  it('does not mark the plan confirmed while any current bill is a draft', () => {
    expect(planStage({ hasMenu: true, billStatuses: ['CONFIRMED', 'DRAFT'] })).toBe('BILL_ADDED');
    expect(planStage({ hasMenu: true, billStatuses: ['DRAFT', 'CONFIRMED'] })).toBe('BILL_ADDED');
    expect(planStage({ hasMenu: true, billStatuses: ['CONFIRMED', 'CONFIRMED'] })).toBe('BILL_CONFIRMED');
  });

  it('keeps partial receipt coverage in the bill-added stage', () => {
    expect(planStage({ hasMenu: true, billStatuses: ['CONFIRMED'], remainingQuantity: 1 })).toBe(
      'BILL_ADDED',
    );
    expect(planStage({ hasMenu: true, billStatuses: ['CONFIRMED'], remainingQuantity: 0 })).toBe(
      'BILL_CONFIRMED',
    );
  });

  it('derives the five stages without storing a duplicate status', () => {
    expect(planStage({ hasMenu: false })).toBe('NO_MENU');
    expect(planStage({ hasMenu: true })).toBe('ORDERING');
    expect(planStage({ hasMenu: true, orderStatus: 'DRAFT' })).toBe('ORDERING');
    expect(planStage({ hasMenu: true, orderStatus: 'CONFIRMED' })).toBe('ORDER_CONFIRMED');
    expect(planStage({ hasMenu: true, orderStatus: 'CONFIRMED', billStatuses: ['DRAFT'] })).toBe(
      'BILL_ADDED',
    );
    expect(planStage({ hasMenu: true, orderStatus: 'CONFIRMED', billStatuses: ['CONFIRMED'] })).toBe(
      'BILL_CONFIRMED',
    );
  });
});
