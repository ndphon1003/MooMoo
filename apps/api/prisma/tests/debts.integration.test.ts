import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { issueToken } from '../../src/features/users/auth';
import { GET } from '../../app/api/groups/[groupId]/debts/route';

const enabled = process.env.RUN_DEBT_DB_TESTS === 'true' || process.env.CI === 'true';

describe.skipIf(!enabled)('Debt aggregation on disposable PostgreSQL', () => {
  let owner: string;
  let outsider: string;
  let groupId: string;
  let receiver: string;
  let payer: string;
  let planId: string;
  let orderId: string;

  const read = (userId: string) =>
    GET(
      new Request('http://localhost/api/groups/debts', {
        headers: { authorization: `Bearer ${issueToken(userId).accessToken}` },
      }),
      { params: Promise.resolve({ groupId }) },
    );

  beforeAll(async () => {
    const [database] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (database.name !== 'moomoo_debt_test' && !(process.env.CI === 'true' && database.name === 'moomoo')) {
      throw new Error('Refusing to write debt test data outside a disposable database');
    }
    vi.stubEnv('JWT_SECRET', randomBytes(32).toString('hex'));
    const users = await Promise.all(
      ['Receiver', 'Payer', 'Outsider'].map((displayName) =>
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
        name: 'Debt integration test',
        createdById: owner,
        members: { create: [{ userId: owner, role: 'OWNER' }, { userId: users[1].id }] },
      },
      include: { members: true },
    });
    groupId = group.id;
    receiver = group.members.find((member) => member.userId === owner)!.id;
    payer = group.members.find((member) => member.userId === users[1].id)!.id;
    const plan = await db.plan.create({
      data: { groupId, createdByMemberId: receiver, buyerMemberId: receiver, title: 'Lunch' },
    });
    planId = plan.id;
    orderId = (await db.order.create({ data: { planId, version: 1 } })).id;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await db.$disconnect();
  });

  async function bill(paidByMemberId: string, memberId: string, amount: bigint, status = 'CONFIRMED') {
    return db.bill.create({
      data: {
        planId,
        orderId,
        paidByMemberId,
        sourceType: 'MANUAL',
        status,
        totalAmount: amount,
        ...(status === 'CONFIRMED' ? { confirmedByMemberId: receiver, confirmedAt: new Date() } : {}),
        splits: { create: { memberId, itemAmount: amount, finalAmount: amount } },
      },
      include: { splits: true },
    });
  }

  it('aggregates confirmed bills, settlements, reversals and opposite debts and rejects outsiders', async () => {
    const first = await bill(receiver, payer, 80000n);
    await bill(receiver, payer, 30000n);
    await bill(receiver, payer, 999000n, 'DRAFT');
    const assertAmount = async (expected: string) => {
      const response = await read(owner);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        groupId,
        myMemberId: receiver,
        receivable: expected,
        payable: '0',
        debts: [{ payer: { memberId: payer }, receiver: { memberId: receiver }, amount: expected }],
      });
    };
    await assertAmount('110000');
    const payment = await db.paymentSettlement.create({
      data: {
        billSplitId: first.splits[0].id,
        type: 'PAYMENT',
        amount: 25000n,
        idempotencyKey: randomUUID(),
        createdByMemberId: receiver,
      },
    });
    await assertAmount('85000');
    await db.paymentSettlement.create({
      data: {
        billSplitId: first.splits[0].id,
        type: 'REVERSAL',
        amount: 25000n,
        reversalOfId: payment.id,
        idempotencyKey: randomUUID(),
        createdByMemberId: receiver,
      },
    });
    await assertAmount('110000');
    await bill(payer, receiver, 40000n);
    await assertAmount('70000');
    expect((await read(outsider)).status).toBe(404);
  });
});
