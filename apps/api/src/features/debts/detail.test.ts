import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDebtDetails, getSourceBill } from './detail';
const { db, getProfile } = vi.hoisted(() => ({
  db: { groupMember: { findFirst: vi.fn() }, bill: { findFirst: vi.fn() }, $queryRaw: vi.fn() },
  getProfile: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ db }));
vi.mock('@/features/users', () => ({ getProfile }));
vi.mock('@/features/groups', () => ({ visibleGroup: {} }));
const groupId = '00000000-0000-4000-8000-000000000001';
const planId = '00000000-0000-4000-8000-000000000002';
const billId = '00000000-0000-4000-8000-000000000003';
function source(payer: string, receiver: string, amount: bigint, plan = planId) {
  return {
    bill_id: billId,
    plan_id: plan,
    plan_title: 'Lunch',
    merchant_name: null,
    confirmed_at: null,
    payer_id: payer,
    payer_user: `u-${payer}`,
    payer_name: payer,
    payer_avatar: null,
    receiver_id: receiver,
    receiver_user: `u-${receiver}`,
    receiver_name: receiver,
    receiver_avatar: null,
    amount,
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  getProfile.mockResolvedValue({ id: 'user' });
  db.groupMember.findFirst.mockResolvedValue({ id: 'a' });
  db.$queryRaw.mockResolvedValue([]);
});
describe('debt detail', () => {
  it('nets all plans into a single transfer and preserves reverse bill references', async () => {
    db.$queryRaw.mockResolvedValue([
      source('a', 'b', 80000n),
      source('a', 'b', 30000n),
      source('b', 'a', 40000n),
    ]);
    const result = await getDebtDetails('user', groupId);
    expect(result.debts).toHaveLength(1);
    expect(result.debts[0]).toMatchObject({
      payer: { memberId: 'a' },
      receiver: { memberId: 'b' },
      amount: '70000',
      bills: [
        { amount: '80000', offset: false },
        { amount: '30000', offset: false },
        { amount: '40000', offset: true },
      ],
    });
  });
  it('omits a fully offset pair', async () => {
    db.$queryRaw.mockResolvedValue([source('a', 'b', 40000n), source('b', 'a', 40000n)]);
    expect((await getDebtDetails('user', groupId)).debts).toEqual([]);
  });
  it('passes a plan filter to the query and rejects malformed ids', async () => {
    await getDebtDetails('user', groupId, planId);
    expect(db.$queryRaw.mock.calls[0][0].values).toContain(planId);
    await expect(getDebtDetails('user', groupId, 'bad')).rejects.toMatchObject({ code: 'invalid_plan' });
  });
  it('filters netted pairs by member without changing the amounts', async () => {
    const vu = '00000000-0000-4000-8000-0000000000a2';
    const thao = '00000000-0000-4000-8000-0000000000a3';
    const lan = '00000000-0000-4000-8000-0000000000a1';
    db.$queryRaw.mockResolvedValue([
      source(vu, lan, 80000n),
      source(lan, vu, 30000n),
      source(thao, lan, 63000n),
    ]);
    const onlyVu = await getDebtDetails('user', groupId, undefined, vu);
    expect(onlyVu.debts).toHaveLength(1);
    expect(onlyVu.debts[0]).toMatchObject({
      payer: { memberId: vu },
      receiver: { memberId: lan },
      amount: '50000',
    });
    expect((await getDebtDetails('user', groupId, undefined, lan)).debts).toHaveLength(2);
    await expect(getDebtDetails('user', groupId, undefined, 'bad')).rejects.toMatchObject({
      code: 'invalid_member',
    });
  });
  it('denies an outsider before looking up debts or a bill', async () => {
    db.groupMember.findFirst.mockResolvedValue(null);
    await expect(getDebtDetails('user', groupId)).rejects.toMatchObject({ status: 404 });
    await expect(getSourceBill('user', groupId, billId)).rejects.toMatchObject({ status: 404 });
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(db.bill.findFirst).not.toHaveBeenCalled();
  });
  it('only fetches confirmed bills in the authorized group', async () => {
    db.bill.findFirst.mockResolvedValue(null);
    await expect(getSourceBill('user', groupId, billId)).rejects.toMatchObject({ code: 'bill_not_found' });
    expect(db.bill.findFirst.mock.calls[0][0].where).toEqual({
      id: billId,
      status: 'CONFIRMED',
      plan: { groupId },
    });
  });
});
