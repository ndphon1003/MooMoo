import { randomBytes, randomInt } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { issueToken } from '../../src/features/users/auth';
import { GET as details } from '../../app/api/groups/[groupId]/debt-details/route';
import { GET as billDetail } from '../../app/api/groups/[groupId]/bills/[billId]/route';
const enabled = process.env.RUN_DEBT_DB_TESTS === 'true' || process.env.CI === 'true';

describe.skipIf(!enabled)('Debt details on disposable PostgreSQL', () => {
  let owner: string;
  let outsider: string;
  let groupId: string;
  let me: string;
  let other: string;
  let plan1: string;
  let plan2: string;
  let billId: string;
  const request = (userId: string, query = '') =>
    new Request(`http://localhost/api/test${query}`, {
      headers: { authorization: `Bearer ${issueToken(userId).accessToken}` },
    });
  beforeAll(async () => {
    const [database] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (database.name !== 'moomoo_debt_test' && !(process.env.CI === 'true' && database.name === 'moomoo')) {
      throw new Error('Refusing to write debt test data outside a disposable database');
    }
    vi.stubEnv('JWT_SECRET', randomBytes(32).toString('hex'));
    const users = await Promise.all(
      ['Debt receiver', 'Debt payer', 'Outsider'].map((displayName) =>
        db.user.create({
          data: {
            displayName,
            phoneNumber: '+199' + randomInt(1_000_000_000, 10_000_000_000),
            passwordHash: 'test-only',
          },
        }),
      ),
    );
    owner = users[0].id;
    outsider = users[2].id;
    const group = await db.group.create({
      data: {
        name: 'Debt detail integration',
        createdById: owner,
        members: { create: [{ userId: owner, role: 'OWNER' }, { userId: users[1].id }] },
      },
      include: { members: true },
    });
    groupId = group.id;
    me = group.members.find((m) => m.userId === owner)!.id;
    other = group.members.find((m) => m.userId === users[1].id)!.id;
    async function plan(title: string) {
      const p = await db.plan.create({ data: { groupId, createdByMemberId: me, buyerMemberId: me, title } });
      const order = await db.order.create({ data: { planId: p.id, version: 1 } });
      return { id: p.id, orderId: order.id };
    }
    const first = await plan('Bún bò');
    const second = await plan('Trà sữa');
    plan1 = first.id;
    plan2 = second.id;
    async function bill(
      p: typeof first,
      paidBy: string,
      owing: string,
      amount: bigint,
      status = 'CONFIRMED',
    ) {
      return db.bill.create({
        data: {
          planId: p.id,
          orderId: p.orderId,
          paidByMemberId: paidBy,
          sourceType: 'MANUAL',
          merchantName: 'Quán thử nghiệm',
          status,
          totalAmount: amount,
          subtotal: amount,
          ...(status === 'CONFIRMED' ? { confirmedAt: new Date(), confirmedByMemberId: me } : {}),
          items: {
            create: { itemName: 'Món thử nghiệm', quantity: 1, unitPrice: amount, totalAmount: amount },
          },
          splits: { create: { memberId: owing, itemAmount: amount, finalAmount: amount } },
        },
      });
    }
    billId = (await bill(first, me, other, 80000n)).id;
    await bill(second, me, other, 30000n);
    await bill(second, other, me, 40000n);
    await bill(first, me, other, 999000n, 'DRAFT');
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await db.$disconnect();
  });
  it('shows one 70k net transfer across plans, plan-only views and the matching bill', async () => {
    const params = { params: Promise.resolve({ groupId }) };
    const all = await details(request(owner), params);
    const rows = (await all.json()).debts;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      payer: { memberId: other },
      receiver: { memberId: me },
      amount: '70000',
    });
    expect(rows[0].bills).toHaveLength(3);
    expect(rows[0].bills.filter((b: { offset: boolean }) => b.offset)).toHaveLength(1);
    const first = await details(request(owner, `?planId=${plan1}`), params);
    expect((await first.json()).debts[0]).toMatchObject({ amount: '80000', payer: { memberId: other } });
    const second = await details(request(owner, `?planId=${plan2}`), params);
    expect((await second.json()).debts[0]).toMatchObject({ amount: '10000', payer: { memberId: me } });
    const source = await billDetail(request(owner), { params: Promise.resolve({ groupId, billId }) });
    expect(await source.json()).toMatchObject({
      id: billId,
      plan: { id: plan1, title: 'Bún bò' },
      totalAmount: '80000',
      items: [{ itemName: 'Món thử nghiệm', totalAmount: '80000' }],
    });
    expect((await details(request(outsider), params)).status).toBe(404);
    expect(
      (await billDetail(request(outsider), { params: Promise.resolve({ groupId, billId }) })).status,
    ).toBe(404);
  });
});
