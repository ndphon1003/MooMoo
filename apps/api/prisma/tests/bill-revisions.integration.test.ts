import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import {
  confirmBill,
  createManualBill,
  discardBill,
  editBill,
  getBill,
  listBills,
  reviseBill,
} from '@/features/bills';
import { completePurchases, getPlan } from '@/features/groups';
import {
  confirmReceived,
  createPaymentRequests,
  getDebtDetails,
  getGroupDebts,
  listPaymentRequests,
} from '@/features/debts';

// DB-04: revising a confirmed bill keeps money already received and recalculates debts.
vi.mock('../../src/features/bills/ai', () => ({ readReceipt: vi.fn(), suggestReceiptMatches: vi.fn() }));
const enabled = process.env.RUN_BILL_DB_TESTS === 'true' || process.env.CI === 'true';

describe.skipIf(!enabled)('Bill revisions on disposable PostgreSQL', () => {
  beforeAll(async () => {
    const [database] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (database.name !== 'moomoo_bill_test' && !(process.env.CI === 'true' && database.name === 'moomoo')) {
      throw new Error('Refusing to write bill test data outside a disposable database');
    }
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  async function fixture() {
    const users = await Promise.all(
      ['Vũ', 'Phôn', 'Thảo'].map((displayName) =>
        db.user.create({
          data: {
            displayName,
            phoneNumber: '+199' + randomInt(1_000_000_000, 10_000_000_000),
            passwordHash: 'test-only',
          },
        }),
      ),
    );
    const [buyer, a, b] = users.map((user) => user.id);
    const group = await db.group.create({
      data: {
        name: 'Revision',
        createdById: buyer,
        members: { create: [{ userId: buyer, role: 'OWNER' }, { userId: a }, { userId: b }] },
      },
      include: { members: true },
    });
    const id = (userId: string) => group.members.find((row) => row.userId === userId)!.id;
    const plan = await db.plan.create({
      data: { groupId: group.id, title: 'Trưa', createdByMemberId: id(buyer), buyerMemberId: id(buyer) },
    });
    const order = await db.order.create({
      data: {
        planId: plan.id,
        version: 1,
        status: 'CONFIRMED',
        processingStatus: 'READY',
        confirmedByMemberId: id(buyer),
        confirmedAt: new Date(),
        items: {
          create: [
            { memberId: id(a), itemName: 'Cà phê', quantity: 1, unitPrice: 45000n },
            { memberId: id(b), itemName: 'Trà', quantity: 1, unitPrice: 30000n },
          ],
        },
      },
      include: { items: { orderBy: { itemName: 'asc' } } },
    });
    const [coffee, tea] = order.items;
    return {
      buyer,
      a,
      b,
      buyerId: id(buyer),
      aId: id(a),
      bId: id(b),
      groupId: group.id,
      planId: plan.id,
      orderId: order.id,
      coffee,
      tea,
    };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const receipt = (coffee: number, tea: number) => ({
    merchantName: 'Highlands',
    billNumber: '042',
    subtotal: coffee + tea,
    totalDiscount: 0,
    totalFee: 0,
    totalAmount: coffee + tea,
    items: [
      { itemName: 'Cà phê', quantity: 1, unitPrice: coffee, totalAmount: coffee },
      { itemName: 'Trà', quantity: 1, unitPrice: tea, totalAmount: tea },
    ],
  });
  const matches = (f: Fixture) => [
    { billIndex: 0, orderItemId: f.coffee.id, memberId: f.aId, quantity: 1 },
    { billIndex: 1, orderItemId: f.tea.id, memberId: f.bId, quantity: 1 },
  ];
  type Bill = Awaited<ReturnType<typeof createManualBill>>;
  const confirm = (f: Fixture, bill: Bill) =>
    confirmBill(f.buyer, f.planId, bill.id, {
      expectedRevision: bill.revision,
      reviewed: true,
      resolutions: bill.discrepancies.map((row) => ({ discrepancyId: row.id, reason: 'Đã kiểm tra' })),
    });
  const pair = async (f: Fixture, userId: string) =>
    (await getGroupDebts(userId, f.groupId)).debts.map(
      (row) => `${row.payer.displayName}>${row.receiver.displayName}=${row.amount}`,
    );

  async function confirmedBill(f: Fixture) {
    const created = await createManualBill(f.buyer, f.planId, {
      requestId: randomUUID(),
      orderId: f.orderId,
      receipt: receipt(45000, 30000),
      matches: matches(f),
    });
    return confirm(f, created);
  }

  it('keeps received money, flips an overpaid share and expires stale payment requests', async () => {
    const f = await fixture();
    const original = await confirmedBill(f);
    await confirmReceived(f.buyer, f.groupId, {
      payerMemberId: f.aId,
      amount: 45000,
      idempotencyKey: 'paid-a-1',
    });
    await createPaymentRequests(f.buyer, f.groupId, { payerMemberIds: [f.bId] });
    expect(await pair(f, f.buyer)).toEqual(['Thảo>Vũ=30000']);

    // Open a revision: the confirmed bill stays current until the revision is confirmed.
    const draft = await reviseBill(f.buyer, f.planId, original.id, {
      expectedRevision: original.revision,
      requestId: randomUUID(),
    });
    expect(draft).toMatchObject({ status: 'DRAFT', version: 2, previousBillId: original.id });
    expect(draft.splits.map((row) => row.finalAmount)).toEqual(original.splits.map((row) => row.finalAmount));
    expect(await pair(f, f.buyer)).toEqual(['Thảo>Vũ=30000']);
    // Asking again returns the same open draft.
    const again = await reviseBill(f.buyer, f.planId, original.id, {
      expectedRevision: original.revision,
      requestId: randomUUID(),
    });
    expect(again.id).toBe(draft.id);
    expect((await listBills(f.buyer, f.planId)).bills.map((row) => row.id).sort()).toEqual(
      [original.id, draft.id].sort(),
    );

    // Coffee was really 35k, tea 25k: A paid 45k so the payer owes A 10k back.
    const edited = await editBill(f.buyer, f.planId, draft.id, {
      expectedRevision: draft.revision,
      receipt: receipt(35000, 25000),
      matches: matches(f),
    });
    const revised = await confirm(f, edited);
    expect(revised.status).toBe('CONFIRMED');
    expect((await getBill(f.buyer, f.planId, original.id)).status).toBe('SUPERSEDED');
    // The payment time stays the original one.
    expect(new Date(revised.purchasedAt!).getTime()).toBe(new Date(original.confirmedAt!).getTime());
    const refund = (await getDebtDetails(f.buyer, f.groupId)).debts.find(
      (row) => row.receiver.memberId === f.aId,
    );
    expect(refund?.bills).toEqual([
      expect.objectContaining({ amount: '10000', refund: true, offset: false }),
    ]);
    expect((await listBills(f.buyer, f.planId)).bills.map((row) => row.id)).toEqual([revised.id]);
    expect((await pair(f, f.buyer)).sort()).toEqual(['Thảo>Vũ=25000', 'Vũ>Phôn=10000']);
    const shares = (await getBill(f.buyer, f.planId, revised.id)).splits;
    expect(shares.find((row) => row.memberId === f.aId)).toMatchObject({
      finalAmount: '35000',
      settledAmount: '45000',
      outstandingAmount: '-10000',
    });
    // The 30k request no longer matches the 25k debt.
    expect((await listPaymentRequests(f.buyer, f.groupId)).requests).toEqual([]);
    expect(
      await db.paymentRequest.findMany({ where: { groupId: f.groupId }, select: { status: true } }),
    ).toEqual([{ status: 'EXPIRED' }]);
    const note = await db.groupMessage.findFirst({
      where: { groupId: f.groupId, type: 'SYSTEM', content: { contains: 'đã sửa Highlands' } },
    });
    expect(note?.content).toContain('75.000 ₫ → 60.000 ₫');

    // A confirms the 10k refund: everyone is even with A, and B still owes 25k.
    await confirmReceived(f.a, f.groupId, {
      payerMemberId: f.buyerId,
      amount: 10000,
      idempotencyKey: 'refund-a',
    });
    expect(await pair(f, f.buyer)).toEqual(['Thảo>Vũ=25000']);
    expect(await db.paymentSettlement.count({ where: { type: 'REFUND' } })).toBeGreaterThan(0);
  });

  it('keeps a zero share for a member dropped after paying, and allows revisions after purchases close', async () => {
    const f = await fixture();
    const original = await confirmedBill(f);
    await confirmReceived(f.buyer, f.groupId, {
      payerMemberId: f.bId,
      amount: 30000,
      idempotencyKey: 'paid-b-1',
    });
    const plan = await getPlan(f.buyer, f.planId);
    await completePurchases(f.buyer, f.planId, {
      reviewed: true,
      reason: 'Đã mua xong',
      expectedRevision: plan.purchaseRevision,
    });
    const draft = await reviseBill(f.buyer, f.planId, original.id, {
      expectedRevision: original.revision,
      requestId: randomUUID(),
    });
    // The tea was never bought: the buyer reassigns it as an extra item they keep themselves.
    const edited = await editBill(f.buyer, f.planId, draft.id, {
      expectedRevision: draft.revision,
      receipt: receipt(45000, 30000),
      matches: [
        { billIndex: 0, orderItemId: f.coffee.id, memberId: f.aId, quantity: 1 },
        { billIndex: 1, orderItemId: null, memberId: f.buyerId, quantity: 1 },
      ],
    });
    const revised = await confirm(f, edited);
    const zero = (await getBill(f.buyer, f.planId, revised.id)).splits.find((row) => row.memberId === f.bId);
    expect(zero).toMatchObject({ finalAmount: '0', settledAmount: '30000', outstandingAmount: '-30000' });
    expect((await pair(f, f.buyer)).sort()).toEqual(['Phôn>Vũ=45000', 'Vũ>Thảo=30000']);
  });

  it('discards a revision without touching the confirmed bill and lets it be revised again', async () => {
    const f = await fixture();
    const original = await confirmedBill(f);
    const draft = await reviseBill(f.buyer, f.planId, original.id, {
      expectedRevision: original.revision,
      requestId: randomUUID(),
    });
    await discardBill(f.buyer, f.planId, draft.id, draft.revision);
    expect((await getBill(f.buyer, f.planId, original.id)).status).toBe('CONFIRMED');
    expect((await pair(f, f.buyer)).sort()).toEqual(['Phôn>Vũ=45000', 'Thảo>Vũ=30000']);
    const next = await reviseBill(f.buyer, f.planId, original.id, {
      expectedRevision: original.revision,
      requestId: randomUUID(),
    });
    expect(next.id).not.toBe(draft.id);
    await expect(
      reviseBill(f.a, f.planId, original.id, {
        expectedRevision: original.revision,
        requestId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'buyer_required' });
  });
});
