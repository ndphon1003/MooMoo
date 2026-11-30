import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '@/lib/db';
import {
  confirmReceived,
  createPaymentRequests,
  getGroupDebts,
  getTransaction,
  listPaymentRequests,
  transferMoney,
  undoReceived,
} from '@/features/debts';

const enabled = process.env.RUN_PAYMENT_DB_TESTS === 'true' || process.env.CI === 'true';

describe.skipIf(!enabled)('Payments on disposable PostgreSQL', () => {
  // Lan paid the bills; Vũ and Thảo owe her. Vũ also paid one bill that Lan owes him.
  let lan: string, vu: string, thao: string;
  let lanM: string, vuM: string, thaoM: string;
  let groupId: string;
  let planId: string;
  let orderId: string;

  async function bill(paidBy: string, owing: string, amount: bigint) {
    await db.bill.create({
      data: {
        planId,
        orderId,
        paidByMemberId: paidBy,
        sourceType: 'MANUAL',
        merchantName: 'Quán thử nghiệm',
        status: 'CONFIRMED',
        totalAmount: amount,
        subtotal: amount,
        confirmedAt: new Date(),
        confirmedByMemberId: paidBy,
        items: { create: { itemName: 'Món', quantity: 1, unitPrice: amount, totalAmount: amount } },
        splits: { create: { memberId: owing, itemAmount: amount, finalAmount: amount } },
      },
    });
  }
  const owed = async (userId: string, payer: string) =>
    (await getGroupDebts(userId, groupId)).debts.find((d) => d.payer.memberId === payer)?.amount ?? '0';
  const balance = async (userId: string) =>
    (await db.wallet.findUniqueOrThrow({ where: { userId } })).balance;

  beforeAll(async () => {
    const [database] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (
      database.name !== 'moomoo_payment_test' &&
      !(process.env.CI === 'true' && database.name === 'moomoo')
    ) {
      throw new Error('Refusing to write payment test data outside a disposable database');
    }
    const users = await Promise.all(
      ['Lan', 'Vũ', 'Thảo'].map((displayName) =>
        db.user.create({
          data: {
            displayName,
            phoneNumber: '+198' + randomInt(1_000_000_000, 10_000_000_000),
            passwordHash: 'test-only',
          },
        }),
      ),
    );
    [lan, vu, thao] = users.map((u) => u.id);
    await db.wallet.updateMany({ where: { userId: { in: [lan, vu] } }, data: { balance: 500_000n } });
    const group = await db.group.create({
      data: {
        name: 'Payments integration',
        createdById: lan,
        members: { create: [{ userId: lan, role: 'OWNER' }, { userId: vu }, { userId: thao }] },
      },
      include: { members: true },
    });
    groupId = group.id;
    const member = (u: string) => group.members.find((m) => m.userId === u)!.id;
    [lanM, vuM, thaoM] = [member(lan), member(vu), member(thao)];
    const plan = await db.plan.create({
      data: { groupId, createdByMemberId: lanM, buyerMemberId: lanM, title: 'Cafe' },
    });
    planId = plan.id;
    orderId = (await db.order.create({ data: { planId, version: 1 } })).id;
    await bill(lanM, vuM, 80_000n);
    await bill(vuM, lanM, 30_000n);
    await bill(lanM, thaoM, 63_000n);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('sending a request twice keeps one open request and one chat message', async () => {
    const first = await createPaymentRequests(lan, groupId, { payerMemberIds: [vuM], planId });
    const second = await createPaymentRequests(lan, groupId, { payerMemberIds: [vuM], planId });
    expect(first.requests[0]).toMatchObject({ amount: '50000', created: true, payer: { displayName: 'Vũ' } });
    expect(second.requests[0]).toMatchObject({ id: first.requests[0].id, created: false });
    expect(await db.paymentRequest.count({ where: { groupId, status: 'PENDING' } })).toBe(1);
    const messages = await db.groupMessage.count({ where: { groupId, type: 'SYSTEM' } });
    expect(messages).toBe(1);
    expect(await db.planMessage.count({ where: { planId, type: 'SYSTEM' } })).toBe(1);
  });

  it('a request expires when the balance changes', async () => {
    const { requests } = await createPaymentRequests(lan, groupId, { payerMemberIds: [thaoM] });
    await bill(lanM, thaoM, 7_000n);
    expect((await listPaymentRequests(lan, groupId)).requests.map((r) => r.id)).not.toContain(requests[0].id);
    expect((await db.paymentRequest.findUniqueOrThrow({ where: { id: requests[0].id } })).status).toBe(
      'EXPIRED',
    );
  });

  it('tapping confirm twice transfers once and nets both directions', async () => {
    const key = randomUUID();
    const body = { receiverMemberId: lanM, amount: 50_000, message: 'Trả tiền cafe', idempotencyKey: key };
    const first = await transferMoney(vu, groupId, body);
    const again = await transferMoney(vu, groupId, body);
    expect(again.id).toBe(first.id);
    expect(first).toMatchObject({
      status: 'SUCCESS',
      provider: 'MOCK',
      amount: '50000',
      receiver: { displayName: 'Lan' },
    });
    expect(first.transactionCode).toMatch(/^\d{10}$/);
    // US-03: paid into Lan's mapped simulated wallet; only the last 4 digits are shown.
    expect(first.receiverWallet).toEqual({
      walletMode: 'simulated',
      phoneNumber: expect.stringMatching(/^••• \d{4}$/),
    });
    expect(await balance(vu)).toBe(450_000n);
    expect(await balance(lan)).toBe(550_000n);
    expect(await owed(lan, vuM)).toBe('0');
    expect(await owed(vu, lanM)).toBe('0');
    const request = await db.paymentRequest.findFirstOrThrow({ where: { groupId, payerMemberId: vuM } });
    expect(request.status).toBe('SETTLED');
    expect(await getTransaction(thao, groupId, first.id)).toMatchObject({
      message: 'Trả tiền cafe',
      reversed: false,
    });
    await expect(transferMoney(vu, groupId, { ...body, amount: 1_000 })).rejects.toMatchObject({
      status: 409,
    });
  });

  it('refuses overpaying and transfers without enough money, leaving the debt', async () => {
    await expect(
      transferMoney(thao, groupId, { receiverMemberId: lanM, amount: 70_001, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({ status: 409, code: 'debt_changed' });
    await expect(
      transferMoney(thao, groupId, { receiverMemberId: lanM, amount: 70_000, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({ status: 422, code: 'insufficient_funds' });
    expect(await owed(lan, thaoM)).toBe('70000');
  });

  it('confirming receipt twice settles once, and undo brings the debt back', async () => {
    const key = randomUUID();
    const first = await confirmReceived(lan, groupId, { payerMemberId: thaoM, idempotencyKey: key });
    const again = await confirmReceived(lan, groupId, { payerMemberId: thaoM, idempotencyKey: key });
    expect(again.id).toBe(first.id);
    expect(first).toMatchObject({ provider: 'MANUAL', amount: '70000', reversed: false });
    expect(await owed(lan, thaoM)).toBe('0');
    await expect(undoReceived(thao, groupId, first.id)).rejects.toMatchObject({ status: 403 });
    const undone = await undoReceived(lan, groupId, first.id);
    expect(undone.reversed).toBe(true);
    expect(await owed(lan, thaoM)).toBe('70000');
    expect((await undoReceived(lan, groupId, first.id)).reversed).toBe(true);
    expect(await owed(lan, thaoM)).toBe('70000');
    const mock = await db.paymentTransaction.findFirstOrThrow({ where: { groupId, provider: 'MOCK' } });
    await expect(undoReceived(lan, groupId, mock.id)).rejects.toMatchObject({ status: 409 });
  });
});
