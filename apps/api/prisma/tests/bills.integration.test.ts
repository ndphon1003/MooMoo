import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { storage } from '@/lib/storage';
import {
  confirmBill,
  createManualBill,
  discardBill,
  editBill,
  extractBill,
  getBill,
  listBills,
  reconcileBill,
  uploadBillImage,
} from '@/features/bills';
import { cancelUnpurchasedPlan, completePurchases, getGroup, getPlan, leaveGroup } from '@/features/groups';
import { getGroupDebts } from '@/features/debts';
import { confirmOrder, getOrder } from '@/features/orders';

const ai = vi.hoisted(() => ({ readReceipt: vi.fn(), suggestReceiptMatches: vi.fn() }));
vi.mock('../../src/features/bills/ai', () => ai);
const enabled = process.env.RUN_BILL_DB_TESTS === 'true' || process.env.CI === 'true';

describe.skipIf(!enabled)('Bill lifecycle and debt on disposable PostgreSQL', () => {
  beforeAll(async () => {
    const [database] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (database.name !== 'moomoo_bill_test' && !(process.env.CI === 'true' && database.name === 'moomoo')) {
      throw new Error('Refusing to write bill test data outside a disposable database');
    }
    vi.stubEnv('STORAGE_DRIVER', 'local');
  });
  beforeEach(() => vi.resetAllMocks());
  afterAll(async () => {
    vi.unstubAllEnvs();
    await db.$disconnect();
  });

  async function fixture(quantity = 1) {
    const users = await Promise.all(
      ['Buyer', 'Member', 'Outsider'].map((displayName) =>
        db.user.create({
          data: {
            displayName,
            phoneNumber: '+199' + randomInt(1_000_000_000, 10_000_000_000),
            passwordHash: 'test-only',
          },
        }),
      ),
    );
    const [buyer, member, outsider] = users.map((user) => user.id);
    const group = await db.group.create({
      data: {
        name: 'Bill integration',
        createdById: buyer,
        members: { create: [{ userId: buyer, role: 'OWNER' }, { userId: member }] },
      },
      include: { members: true },
    });
    const payerId = group.members.find((row) => row.userId === buyer)!.id;
    const memberId = group.members.find((row) => row.userId === member)!.id;
    const plan = await db.plan.create({
      data: { groupId: group.id, title: 'Lunch', createdByMemberId: payerId, buyerMemberId: payerId },
    });
    const order = await db.order.create({
      data: {
        planId: plan.id,
        version: 1,
        status: 'CONFIRMED',
        processingStatus: 'READY',
        confirmedByMemberId: payerId,
        confirmedAt: new Date(),
        items: { create: { memberId, itemName: 'Coffee', quantity, unitPrice: 45000n } },
      },
      include: { items: true },
    });
    return { buyer, member, outsider, payerId, memberId, groupId: group.id, planId: plan.id, order };
  }

  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const receipt = (billNumber: string | null = '001', discount = 5000, fee = 0) => ({
    merchantName: 'Coffee Shop',
    billNumber,
    subtotal: 45000,
    totalDiscount: discount,
    totalFee: fee,
    totalAmount: 45000 - discount + fee,
    items: [{ itemName: 'Coffee', quantity: 1, unitPrice: 45000, totalAmount: 45000 }],
  });
  const matches = (f: Fixture) => [
    { billIndex: 0, orderItemId: f.order.items[0].id, memberId: f.memberId, quantity: 1 },
  ];
  function body(f: Fixture, billNumber: string | null = '001', requestId = randomUUID()) {
    return { requestId, orderId: f.order.id, receipt: receipt(billNumber), matches: matches(f) };
  }
  const confirm = (f: Fixture, bill: Awaited<ReturnType<typeof createManualBill>>, notPurchased = false) =>
    confirmBill(f.buyer, f.planId, bill.id, {
      expectedRevision: bill.revision,
      reviewed: true,
      resolutions: bill.discrepancies.map((row) => ({
        discrepancyId: row.id,
        reason: 'Reviewed receipt',
        ...(notPurchased && row.type === 'QUANTITY' ? { notPurchased: true } : {}),
      })),
    });
  const upload = (f: Fixture, bytes: Uint8Array, requestId = randomUUID()) => {
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }), 'receipt.jpg');
    const req = new Request('http://localhost/bills', { method: 'POST', body: form });
    return uploadBillImage(f.buyer, f.planId, f.order.id, requestId, req);
  };

  it('creates, reconciles, edits, persists adjustments, confirms debt once and checks authorization', async () => {
    const f = await fixture();
    const input = body(f);
    const raw = await createManualBill(f.buyer, f.planId, { ...input, matches: undefined });
    expect(raw.splits).toEqual([]);
    ai.suggestReceiptMatches.mockResolvedValue([{ billIndex: 0, orderItemIds: [f.order.items[0].id] }]);
    const reconciled = await reconcileBill(f.buyer, f.planId, raw.id, { expectedRevision: raw.revision });
    expect(reconciled.splits[0].finalAmount).toBe('40000');
    expect((await getGroupDebts(f.buyer, f.groupId)).receivable).toBe('0');
    await expect(
      reconcileBill(f.buyer, f.planId, raw.id, { expectedRevision: raw.revision }),
    ).rejects.toMatchObject({ code: 'bill_revision_conflict' });
    const edited = await editBill(f.buyer, f.planId, raw.id, {
      expectedRevision: reconciled.revision,
      receipt: receipt('001', 5001, 2),
      matches: matches(f),
    });
    expect(edited.splits[0]).toMatchObject({ discountAmount: '5001', feeAmount: '2', finalAmount: '40001' });
    expect(edited.adjustments).toHaveLength(2);
    await expect(
      editBill(f.member, f.planId, raw.id, {
        expectedRevision: edited.revision,
        receipt: receipt(),
        matches: matches(f),
      }),
    ).rejects.toMatchObject({ code: 'buyer_required' });
    await expect(getBill(f.outsider, f.planId, raw.id)).rejects.toMatchObject({ status: 403 });
    const confirmed = await confirm(f, edited);
    expect(confirmed.status).toBe('CONFIRMED');
    expect(confirmed.adjustments.every((row) => row.status === 'CONFIRMED')).toBe(true);
    expect((await confirm(f, edited)).id).toBe(confirmed.id);
    expect((await getGroupDebts(f.buyer, f.groupId)).receivable).toBe('40001');
    const retry = await createManualBill(f.buyer, f.planId, { ...input, matches: undefined });
    expect(retry.revision).toBe(confirmed.revision);
    expect(retry.totalAmount).toBe('40001');
    await expect(
      createManualBill(f.buyer, f.planId, { ...input, receipt: receipt('different') }),
    ).rejects.toMatchObject({ code: 'bill_request_conflict' });
  });

  it('blocks departure until partial purchases are covered or explicitly waived', async () => {
    const f = await fixture(2);
    await expect(leaveGroup(f.member, f.groupId)).rejects.toMatchObject({
      code: 'pending_purchase_obligations',
    });
    await expect(leaveGroup(f.buyer, f.groupId)).rejects.toMatchObject({
      code: 'pending_purchase_obligations',
    });
    const first = await createManualBill(f.buyer, f.planId, {
      ...body(f),
      receipt: receipt('001', 45000),
    });
    await confirm(f, first);
    expect(await getPlan(f.buyer, f.planId)).toMatchObject({
      stage: 'BILL_ADDED',
      coverage: { ordered: 2, purchased: 1, unpurchased: 0, remaining: 1 },
    });
    await expect(leaveGroup(f.member, f.groupId)).rejects.toMatchObject({
      code: 'pending_purchase_obligations',
    });
    const group = await getGroup(f.buyer, f.groupId);
    expect(group.plans).toEqual([
      expect.objectContaining({ id: f.planId, stage: 'BILL_ADDED', paidOff: false }),
    ]);
    const second = await createManualBill(f.buyer, f.planId, {
      ...body(f, '002'),
      receipt: receipt('002', 45000),
    });
    const approved = await confirmBill(f.buyer, f.planId, second.id, {
      expectedRevision: second.revision,
      reviewed: true,
      resolutions: [],
      duplicateReview: { ids: [first.id], reason: 'Separate second purchase' },
    });
    expect(approved.status).toBe('CONFIRMED');
    expect(await getPlan(f.buyer, f.planId)).toMatchObject({
      stage: 'BILL_CONFIRMED',
      coverage: { ordered: 2, purchased: 2, unpurchased: 0, remaining: 0 },
    });
    expect(await leaveGroup(f.member, f.groupId)).toEqual({ left: true });
  });

  it('waives only explicitly unpurchased quantities and permits all-unpurchased cancellation', async () => {
    const f = await fixture(2);
    const bill = await createManualBill(f.buyer, f.planId, {
      ...body(f),
      receipt: receipt('001', 45000),
    });
    await confirm(f, bill, true);
    expect(await getPlan(f.buyer, f.planId)).toMatchObject({
      stage: 'BILL_CONFIRMED',
      coverage: { ordered: 2, purchased: 1, unpurchased: 1, remaining: 0 },
    });
    expect(await leaveGroup(f.member, f.groupId)).toEqual({ left: true });
    const another = await fixture();
    expect(
      await cancelUnpurchasedPlan(another.buyer, another.planId, {
        reviewed: true,
        reason: 'Order cancelled before purchase',
      }),
    ).toEqual({ status: 'CANCELLED' });
    expect(await leaveGroup(another.member, another.groupId)).toEqual({ left: true });
  });

  it('uploads and extracts real stored bytes, blocks duplicate bytes and discards in-flight reconciliation', async () => {
    const f = await fixture();
    const image = new Uint8Array([0xff, 0xd8, 0xff, 0x01]);
    const uploaded = await upload(f, image);
    await expect(upload(f, image)).rejects.toMatchObject({ code: 'duplicate_bill_image' });
    ai.readReceipt.mockResolvedValue(receipt());
    const extracted = await extractBill(f.buyer, f.planId, uploaded.id);
    expect(extracted.items).toHaveLength(1);
    expect(extracted.splits).toEqual([]);
    let entered!: () => void;
    let finish!: (value: unknown) => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    ai.suggestReceiptMatches.mockImplementationOnce(() => {
      entered();
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const running = reconcileBill(f.buyer, f.planId, uploaded.id, { expectedRevision: extracted.revision });
    const settled = running.catch((error: unknown) => error);
    await started;
    await expect(
      reconcileBill(f.buyer, f.planId, uploaded.id, { expectedRevision: extracted.revision }),
    ).rejects.toMatchObject({ code: 'bill_ai_running' });
    expect(ai.suggestReceiptMatches).toHaveBeenCalledOnce();
    const row = await db.bill.findUniqueOrThrow({ where: { id: uploaded.id } });
    expect(await discardBill(f.buyer, f.planId, uploaded.id)).toMatchObject({ discarded: true });
    finish([{ billIndex: 0, orderItemIds: [f.order.items[0].id] }]);
    expect(await settled).toMatchObject({ code: 'not_found' });
    expect(await storage().exists(row.imageKey!)).toBe(false);
    expect(await discardBill(f.buyer, f.planId, uploaded.id)).toMatchObject({ discarded: true });
    expect((await listBills(f.buyer, f.planId)).bills).toEqual([]);
    expect(await getPlan(f.buyer, f.planId)).toMatchObject({ stage: 'ORDER_CONFIRMED' });
    expect(await db.bill.count({ where: { orderId: f.order.id, status: { not: 'DISCARDED' } } })).toBe(0);
    const replacement = await upload(f, image);
    await discardBill(f.buyer, f.planId, replacement.id);
  });

  it('rejects accidental overwrite and preserves valid reviewed data when AI fails', async () => {
    const f = await fixture();
    const bill = await createManualBill(f.buyer, f.planId, body(f));
    await expect(
      reconcileBill(f.buyer, f.planId, bill.id, { expectedRevision: bill.revision }),
    ).rejects.toMatchObject({ code: 'bill_overwrite_required' });
    ai.suggestReceiptMatches.mockRejectedValueOnce(new Error('AI unavailable'));
    await expect(
      reconcileBill(f.buyer, f.planId, bill.id, {
        expectedRevision: bill.revision,
        overwrite: true,
      }),
    ).rejects.toThrow('AI unavailable');
    const saved = await getBill(f.buyer, f.planId, bill.id);
    expect(saved.revision).toBe(bill.revision);
    // GET adds paid status, which is null on a draft (#225).
    expect(saved.splits).toEqual(
      bill.splits.map((split) => ({ ...split, settledAmount: null, outstandingAmount: null })),
    );
    expect(saved.reconciliationRunning).toBe(false);
  });

  it('detects missing-number and manual duplicates while allowing explicit separate purchases', async () => {
    const f = await fixture(2);
    const first = await createManualBill(f.buyer, f.planId, body(f, null));
    await confirm(f, first);
    const second = await createManualBill(f.buyer, f.planId, body(f, null));
    const detail = await getBill(f.buyer, f.planId, second.id);
    expect(detail.duplicateCandidates).toEqual([{ id: first.id, planId: f.planId, definite: false }]);
    await expect(confirm(f, second)).rejects.toMatchObject({ code: 'duplicate_bill_review' });
    expect((await getGroupDebts(f.buyer, f.groupId)).receivable).toBe('40000');
    await confirmBill(f.buyer, f.planId, second.id, {
      expectedRevision: second.revision,
      reviewed: true,
      resolutions: [],
      duplicateReview: { ids: [first.id], reason: 'Verified second purchase' },
    });
    expect((await getGroupDebts(f.buyer, f.groupId)).receivable).toBe('80000');
  });

  it('serializes competing confirmations for the same remaining order quantity', async () => {
    const f = await fixture();
    const first = await createManualBill(f.buyer, f.planId, body(f, 'a'));
    const second = await createManualBill(f.buyer, f.planId, body(f, 'b'));
    const results = await Promise.allSettled([confirm(f, first), confirm(f, second)]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    expect((await getGroupDebts(f.buyer, f.groupId)).receivable).toBe('40000');
  });

  it('returns the same manual resource for concurrent identical create requests', async () => {
    const f = await fixture();
    const payload = body(f);
    const results = await Promise.all([
      createManualBill(f.buyer, f.planId, payload),
      createManualBill(f.buyer, f.planId, payload),
    ]);
    expect(results[0].id).toBe(results[1].id);
    expect(await db.bill.count({ where: { planId: f.planId } })).toBe(1);
  });

  it('discards an unsuccessful storage reservation and allows replacing the confirmed order', async () => {
    const f = await fixture();
    const requestId = randomUUID();
    const image = new Uint8Array([0xff, 0xd8, 0xff, 0x02]);
    vi.stubEnv('STORAGE_DRIVER', 'not-configured');
    try {
      await expect(upload(f, image, requestId)).rejects.toMatchObject({ code: 'storage_unavailable' });
    } finally {
      vi.stubEnv('STORAGE_DRIVER', 'local');
    }
    expect((await getBill(f.buyer, f.planId, requestId)).processingStatus).toBe('PENDING');
    const menu = await db.menu.create({
      data: {
        planId: f.planId,
        uploadedByMemberId: f.payerId,
        sourceType: 'TEXT',
        processingStatus: 'READY',
        items: { create: { name: 'Tea', basePrice: 35000n } },
      },
      include: { items: true },
    });
    const draft = await db.order.create({
      data: {
        planId: f.planId,
        version: 2,
        processingStatus: 'READY',
        orderMenus: { create: { menuId: menu.id } },
        items: {
          create: {
            memberId: f.memberId,
            menuItemId: menu.items[0].id,
            itemName: 'Tea',
            quantity: 1,
            unitPrice: 35000n,
          },
        },
      },
    });
    const view = await getOrder(f.buyer, f.planId, draft.id);
    const request = { expectedRevision: view.revision };
    await expect(confirmOrder(f.buyer, f.planId, draft.id, request)).rejects.toMatchObject({
      status: 409,
    });
    await discardBill(f.buyer, f.planId, requestId);
    const confirmed = await confirmOrder(f.buyer, f.planId, draft.id, request);
    expect(confirmed.status).toBe('CONFIRMED');
    expect((await db.order.findUniqueOrThrow({ where: { id: f.order.id } })).status).toBe('SUPERSEDED');
  });

  it('rejects duplicate receipt identity even when the image bytes differ', async () => {
    const f = await fixture(2);
    ai.readReceipt.mockResolvedValue({ ...receipt(), purchasedAt: '2026-11-29T12:00:00Z' });
    ai.suggestReceiptMatches.mockResolvedValue([{ billIndex: 0, orderItemIds: [f.order.items[0].id] }]);
    async function reconcileImage(lastByte: number) {
      const uploaded = await upload(f, new Uint8Array([0xff, 0xd8, 0xff, lastByte]));
      const extracted = await extractBill(f.buyer, f.planId, uploaded.id);
      return reconcileBill(f.buyer, f.planId, extracted.id, { expectedRevision: extracted.revision });
    }
    const first = await reconcileImage(0x03);
    await confirm(f, first);
    const second = await reconcileImage(0x04);
    expect((await getBill(f.buyer, f.planId, second.id)).duplicateCandidates).toEqual([
      { id: first.id, planId: f.planId, definite: true },
    ]);
    await expect(confirm(f, second)).rejects.toMatchObject({ code: 'duplicate_bill' });
    await expect(discardBill(f.buyer, f.planId, first.id)).rejects.toMatchObject({ status: 409 });
    expect((await getGroupDebts(f.buyer, f.groupId)).receivable).toBe('40000');
    await discardBill(f.buyer, f.planId, second.id);
  });

  it('cannot restore a discarded bill when extraction completes late', async () => {
    const f = await fixture();
    const bill = await upload(f, new Uint8Array([0xff, 0xd8, 0xff, 0x05]));
    let entered!: () => void;
    let finish!: (value: unknown) => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    ai.readReceipt.mockImplementationOnce(() => {
      entered();
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const running = extractBill(f.buyer, f.planId, bill.id);
    const settled = running.catch((error: unknown) => error);
    await started;
    await discardBill(f.buyer, f.planId, bill.id);
    finish(receipt());
    expect(await settled).toMatchObject({ code: 'not_found' });
    const discarded = await db.bill.findUniqueOrThrow({ where: { id: bill.id }, include: { items: true } });
    expect(discarded.status).toBe('DISCARDED');
    expect(discarded.items).toEqual([]);
  });

  it('recovers an expired reservation and enforces a durable daily AI limit', async () => {
    const f = await fixture();
    const bill = await createManualBill(f.buyer, f.planId, body(f));
    await db.bill.update({
      where: { id: bill.id },
      data: { reconcileStartedAt: new Date(Date.now() - 360000), updatedAt: new Date(bill.revision) },
    });
    ai.suggestReceiptMatches.mockResolvedValue([{ billIndex: 0, orderItemIds: [f.order.items[0].id] }]);
    const recovered = await reconcileBill(f.buyer, f.planId, bill.id, {
      expectedRevision: bill.revision,
      overwrite: true,
    });
    expect(recovered.splits[0].finalAmount).toBe('40000');
    await db.billAiAttempt.createMany({ data: Array.from({ length: 29 }, () => ({ billId: bill.id })) });
    await expect(
      reconcileBill(f.buyer, f.planId, bill.id, { expectedRevision: recovered.revision, overwrite: true }),
    ).rejects.toMatchObject({ code: 'bill_ai_rate_limit' });
    expect(ai.suggestReceiptMatches).toHaveBeenCalledOnce();
    const image = await upload(f, new Uint8Array([0xff, 0xd8, 0xff, 0x06]));
    await expect(extractBill(f.buyer, f.planId, image.id)).rejects.toMatchObject({
      code: 'bill_ai_rate_limit',
    });
    expect(ai.readReceipt).not.toHaveBeenCalled();
    await discardBill(f.buyer, f.planId, image.id);
  });

  it('persists largest-remainder rounding over multiple members', async () => {
    const f = await fixture();
    const own = await db.orderItem.create({
      data: {
        orderId: f.order.id,
        memberId: f.payerId,
        itemName: 'Coffee',
        quantity: 1,
        unitPrice: 45000n,
      },
    });
    const bill = await createManualBill(f.buyer, f.planId, {
      ...body(f),
      receipt: {
        ...receipt('rounding', 1, 2),
        subtotal: 90000,
        totalAmount: 90001,
        items: [{ itemName: 'Coffee', quantity: 2, unitPrice: 45000, totalAmount: 90000 }],
      },
      matches: [...matches(f), { billIndex: 0, orderItemId: own.id, memberId: f.payerId, quantity: 1 }],
    });
    expect(bill.splits.map((row) => row.discountAmount).sort()).toEqual(['0', '1']);
    expect(bill.splits.map((row) => row.feeAmount)).toEqual(['1', '1']);
    expect(bill.splits.reduce((sum, row) => sum + BigInt(row.finalAmount), 0n)).toBe(90001n);
    const approved = await confirm(f, bill);
    expect(approved.status).toBe('CONFIRMED');
    const persisted = await db.billSplit.findMany({ where: { billId: bill.id } });
    expect(persisted.reduce((sum, row) => sum + row.finalAmount, 0n)).toBe(90001n);
  });

  async function oppositePlan(f: Fixture) {
    const plan = await db.plan.create({
      data: {
        groupId: f.groupId,
        title: 'Another purchase',
        createdByMemberId: f.memberId,
        buyerMemberId: f.memberId,
      },
    });
    const order = await db.order.create({
      data: {
        planId: plan.id,
        version: 1,
        status: 'CONFIRMED',
        processingStatus: 'READY',
        confirmedByMemberId: f.memberId,
        confirmedAt: new Date(),
        items: { create: { memberId: f.payerId, itemName: 'Coffee', quantity: 1, unitPrice: 45000n } },
      },
      include: { items: true },
    });
    return {
      ...f,
      buyer: f.member,
      member: f.buyer,
      payerId: f.memberId,
      memberId: f.payerId,
      planId: plan.id,
      order,
    };
  }

  it('nets confirmed amounts across separate plans using existing debt views', async () => {
    const f = await fixture();
    const first = await createManualBill(f.buyer, f.planId, body(f));
    await confirm(f, first);
    const other = await oppositePlan(f);
    const second = await createManualBill(other.buyer, other.planId, {
      ...body(other, '002'),
      receipt: receipt('002', 25000),
    });
    await confirm(other, second);
    expect(await getGroupDebts(f.buyer, f.groupId)).toMatchObject({
      receivable: '20000',
      payable: '0',
    });
  });

  it('requires review when concurrent confirmations share a receipt fingerprint across plans', async () => {
    const f = await fixture();
    const other = await oppositePlan(f);
    const first = await createManualBill(f.buyer, f.planId, body(f, null));
    const second = await createManualBill(other.buyer, other.planId, body(other, null));
    const results = await Promise.allSettled([confirm(f, first), confirm(other, second)]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    const bills = await db.bill.count({ where: { plan: { groupId: f.groupId }, status: 'CONFIRMED' } });
    expect(bills).toBe(1);
  });

  it('blocks leaving with draft extra items even after all confirmed order quantities are covered', async () => {
    const f = await fixture();
    const first = await createManualBill(f.buyer, f.planId, {
      ...body(f),
      receipt: receipt('001', 45000),
    });
    await confirm(f, first);
    const extra = await createManualBill(f.buyer, f.planId, {
      ...body(f, 'extra'),
      receipt: {
        ...receipt('extra', 0),
        subtotal: 10000,
        totalAmount: 10000,
        items: [{ itemName: 'Extra', quantity: 1, unitPrice: 10000, totalAmount: 10000 }],
      },
      matches: [{ billIndex: 0, orderItemId: null, memberId: f.memberId, quantity: 1 }],
    });
    await expect(leaveGroup(f.member, f.groupId)).rejects.toMatchObject({
      code: 'pending_purchase_obligations',
    });
    await expect(discardBill(f.member, f.planId, extra.id)).rejects.toMatchObject({
      code: 'buyer_required',
    });
    await discardBill(f.buyer, f.planId, extra.id);
    expect(await leaveGroup(f.member, f.groupId)).toEqual({ left: true });
  });

  it('prevents debt to a previously inactive payer', async () => {
    const f = await fixture();
    const bill = await createManualBill(f.buyer, f.planId, body(f));
    // Simulate a historical draft created before departure guards were deployed.
    await db.plan.update({ where: { id: f.planId }, data: { buyerMemberId: f.memberId } });
    await db.groupMember.update({
      where: { id: f.payerId },
      data: { status: 'LEFT', leftAt: new Date() },
    });
    await expect(
      confirmBill(f.member, f.planId, bill.id, {
        expectedRevision: bill.revision,
        reviewed: true,
        resolutions: [],
      }),
    ).rejects.toMatchObject({ code: 'bill_payer_inactive' });
    expect((await getGroupDebts(f.member, f.groupId)).payable).toBe('0');
  });

  it('keeps a racing departing member active until a confirmed debt has been settled', async () => {
    const f = await fixture();
    const draft = await createManualBill(f.buyer, f.planId, body(f));
    const [confirmation, departure] = await Promise.allSettled([
      confirm(f, draft),
      leaveGroup(f.member, f.groupId),
    ]);
    if (departure.status === 'fulfilled') expect(departure.value.left).toBe(false);
    const approved = confirmation.status === 'fulfilled' ? confirmation.value : await confirm(f, draft);
    expect(approved.status).toBe('CONFIRMED');
    expect((await db.groupMember.findUniqueOrThrow({ where: { id: f.memberId } })).status).toBe('ACTIVE');
    const split = approved.splits[0];
    await db.paymentSettlement.create({
      data: {
        billSplitId: split.id,
        type: 'PAYMENT',
        amount: BigInt(split.finalAmount),
        idempotencyKey: randomUUID(),
        createdByMemberId: f.payerId,
      },
    });
    expect(await leaveGroup(f.buyer, f.groupId)).toEqual({ left: true });
    expect((await db.plan.findUniqueOrThrow({ where: { id: f.planId } })).buyerMemberId).toBe(f.memberId);
    expect((await db.groupMember.findUniqueOrThrow({ where: { id: f.memberId } })).role).toBe('OWNER');
  });

  it('closes remaining purchases without mutating confirmed financial rows', async () => {
    const f = await fixture(2);
    const first = await createManualBill(f.buyer, f.planId, { ...body(f), receipt: receipt('001', 45000) });
    const confirmed = await confirm(f, first);
    const plan = await getPlan(f.buyer, f.planId);
    await completePurchases(f.buyer, f.planId, {
      reviewed: true,
      reason: 'Sold out',
      expectedRevision: plan.purchaseRevision,
    });
    expect(await getPlan(f.buyer, f.planId)).toMatchObject({
      stage: 'BILL_CONFIRMED',
      coverage: { purchased: 1, unpurchased: 1, remaining: 0 },
    });
    expect((await getBill(f.buyer, f.planId, first.id)).revision).toBe(confirmed.revision);
    await expect(createManualBill(f.buyer, f.planId, body(f, '002'))).rejects.toMatchObject({
      code: 'purchases_closed',
    });
    expect(await leaveGroup(f.member, f.groupId)).toEqual({ left: true });
  });

  it('rejects stale discard and accepts current revision', async () => {
    const f = await fixture();
    const bill = await createManualBill(f.buyer, f.planId, body(f));
    const updated = await editBill(f.buyer, f.planId, bill.id, {
      expectedRevision: bill.revision,
      receipt: receipt(),
      matches: matches(f),
    });
    await expect(discardBill(f.buyer, f.planId, bill.id, bill.revision)).rejects.toMatchObject({
      code: 'bill_revision_conflict',
    });
    expect(await discardBill(f.buyer, f.planId, bill.id, updated.revision)).toMatchObject({
      discarded: true,
    });
  });

  it('persists independent discounts and confirms their individual member amounts', async () => {
    const f = await fixture();
    const own = await db.orderItem.create({
      data: { orderId: f.order.id, memberId: f.payerId, itemName: 'Tea', quantity: 1, unitPrice: 45000n },
    });
    const bill = await createManualBill(f.buyer, f.planId, {
      ...body(f),
      receipt: {
        ...receipt('independent', 20000),
        subtotal: 90000,
        totalAmount: 70000,
        items: [
          { itemName: 'Coffee', quantity: 1, unitPrice: 45000, totalAmount: 45000 },
          { itemName: 'Tea', quantity: 1, unitPrice: 45000, totalAmount: 45000 },
        ],
      },
      matches: [...matches(f), { billIndex: 1, orderItemId: own.id, memberId: f.payerId, quantity: 1 }],
      allocation: {
        method: 'PROPORTIONAL',
        discounts: [
          { amount: 15000, method: 'PROPORTIONAL', billIndices: [0] },
          { amount: 5000, method: 'PROPORTIONAL', billIndices: [1] },
        ],
      },
    });
    expect(bill.adjustments).toHaveLength(2);
    expect(bill.splits.find((row) => row.memberId === f.memberId)?.finalAmount).toBe('30000');
    expect(bill.splits.find((row) => row.memberId === f.payerId)?.finalAmount).toBe('40000');
    expect((await confirm(f, bill)).status).toBe('CONFIRMED');
    expect((await getGroupDebts(f.buyer, f.groupId)).receivable).toBe('30000');
  });

  it('allows review of reused receipt numbers when the dates are different or unknown', async () => {
    const f = await fixture(2);
    const first = await createManualBill(f.buyer, f.planId, {
      ...body(f),
      receipt: { ...receipt(), purchasedAt: '2026-11-28T12:00:00+07:00' },
    });
    await confirm(f, first);
    const second = await createManualBill(f.buyer, f.planId, {
      ...body(f),
      receipt: { ...receipt(), purchasedAt: '2026-11-29T12:00:00+07:00' },
    });
    expect((await getBill(f.buyer, f.planId, second.id)).duplicateCandidates).toEqual([
      { id: first.id, planId: f.planId, definite: false },
    ]);
    expect(
      (
        await confirmBill(f.buyer, f.planId, second.id, {
          expectedRevision: second.revision,
          reviewed: true,
          resolutions: [],
          duplicateReview: { ids: [first.id], reason: 'Separate day and purchase' },
        })
      ).status,
    ).toBe('CONFIRMED');
  });
});
