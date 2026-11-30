import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { badRequest, conflict, HttpError, notFound } from '@/lib/http';
import { makeImageKey, readFormImage, storage, verifyImage } from '@/lib/storage';
import { requireGroupMember } from '@/features/users';
import { assertCredentialFree } from '@/features/orders';
import { afterBillRevised, formatVnd, lockGroup } from '@/features/debts';
import { readReceipt, suggestReceiptMatches } from './ai';
import { billShares, defaultAllocation, discountBreakdown, discountParts, validateAllocation } from './split';
import { audit, blocking, proposeMatches, type Difference, type ExpectedItem } from './reconcile';
import { duplicateReceiptCandidates } from './duplicates';
import { explainSplit } from './explain';
import {
  confirmSchema,
  createSchema,
  editSchema,
  input,
  reviseSchema,
  reconcileSchema,
  receiptSchema,
  uuid,
  type Allocation,
  type Match,
  type Receipt,
} from './schema';

type Tx = Omit<typeof db, '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'>;
const include = {
  items: { include: { matches: { orderBy: { id: 'asc' } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
  discrepancies: { orderBy: { id: 'asc' } },
  adjustments: { include: { items: true }, orderBy: { type: 'asc' } },
  splits: { include: { details: { orderBy: { id: 'asc' } } }, orderBy: { memberId: 'asc' } },
  nextBill: { select: { id: true, status: true, version: true } },
} as const satisfies Prisma.BillInclude;
type BillRow = Prisma.BillGetPayload<{ include: typeof include }>;
const maxBills = 100;
const timeout = 5 * 60_000;
const dailyAiLimit = 30;

function validId(id: string) {
  if (!uuid.safeParse(id).success) throw notFound('Resource not found');
}
async function transaction<T>(fn: (tx: Tx) => Promise<T>) {
  try {
    return await db.$transaction(fn, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 5000,
      timeout: 20000,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2034', 'P2002'].includes(error.code)) {
      throw conflict('Bill changed concurrently; refresh and retry', 'bill_conflict');
    }
    throw error;
  }
}
// `revision` writes are allowed after purchases close: revising a bill corrects amounts, it buys nothing.
async function access(tx: Tx, userId: string, planId: string, write: boolean | 'revision' = false) {
  validId(planId);
  const plan = await tx.plan.findUnique({ where: { id: planId } });
  if (!plan) throw notFound('Plan not found');
  const member = await requireGroupMember(userId, plan.groupId, tx);
  if (write && plan.buyerMemberId !== member.id) {
    throw new HttpError(403, 'buyer_required', 'Only the buyer can change bills');
  }
  if (write && plan.status !== 'ACTIVE') throw conflict('Plan is not active');
  if (write === true && plan.purchasesClosedAt) throw conflict('Purchases are closed', 'purchases_closed');
  return { plan, member };
}
/** Bill writes skip the purchase check in access(); this applies it, except to revisions. */
function purchasesOpen(plan: { purchasesClosedAt: Date | null }, bill: { previousBillId: string | null }) {
  if (plan.purchasesClosedAt && !bill.previousBillId)
    throw conflict('Purchases are closed', 'purchases_closed');
}
async function findBill(tx: Tx, planId: string, billId: string) {
  validId(billId);
  const bill = await tx.bill.findFirst({ where: { id: billId, planId }, include });
  if (!bill || bill.status === 'DISCARDED') throw notFound('Bill not found');
  return bill;
}
function draft(bill: BillRow, expectedRevision?: string) {
  if (bill.status !== 'DRAFT') throw conflict('Only draft bills can be changed');
  if (expectedRevision !== undefined && expectedRevision !== bill.updatedAt.toISOString()) {
    throw conflict('Bill revision changed; refresh before reviewing', 'bill_revision_conflict');
  }
}
function nextRevision(bill: BillRow) {
  return new Date(Math.max(Date.now(), bill.updatedAt.getTime() + 1));
}
function ready(bill: BillRow) {
  if (bill.processingStatus !== 'READY') throw conflict('Bill is not ready');
}
function selectedOptions(value: Prisma.JsonValue): NonNullable<ExpectedItem['selectedOptions']> {
  if (!Array.isArray(value)) throw conflict('Invalid confirmed order options');
  return value.map((option) => {
    if (
      !option ||
      typeof option !== 'object' ||
      Array.isArray(option) ||
      typeof option.optionType !== 'string' ||
      typeof option.name !== 'string' ||
      !option.name.trim()
    ) {
      throw conflict('Invalid confirmed order options');
    }
    return { optionType: option.optionType, name: option.name };
  });
}
async function requireConfirmedOrder(tx: Tx, planId: string, orderId: string) {
  validId(orderId);
  const order = await tx.order.findFirst({
    where: { id: orderId, planId, status: 'CONFIRMED', processingStatus: 'READY' },
    select: { id: true },
  });
  if (!order) throw conflict('A confirmed order in this plan is required', 'confirmed_order_required');
}

// `replacing` is the confirmed bill a draft revision replaces: its quantities are free for the revision.
async function orderContext(
  tx: Tx,
  planId: string,
  orderId: string,
  groupId: string,
  replacing?: string | null,
) {
  const others = replacing ? { id: { not: replacing } } : {};
  validId(orderId);
  const order = await tx.order.findFirst({
    where: { id: orderId, planId, status: 'CONFIRMED', processingStatus: 'READY' },
    include: { items: { orderBy: { id: 'asc' } } },
  });
  if (!order) throw conflict('A confirmed order in this plan is required', 'confirmed_order_required');
  const [already, groupMembers, waived] = await Promise.all([
    tx.billItemMatch.findMany({
      where: { status: 'CONFIRMED', billItem: { bill: { orderId, status: 'CONFIRMED', ...others } } },
      select: { orderItemId: true, matchedQuantity: true },
    }),
    tx.groupMember.findMany({ where: { groupId, status: 'ACTIVE' }, select: { id: true } }),
    tx.billDiscrepancy.findMany({
      where: {
        bill: { orderId, status: 'CONFIRMED', ...others },
        status: 'RESOLVED',
        unpurchasedQuantity: { gt: 0 },
      },
      select: { orderItemId: true, unpurchasedQuantity: true },
    }),
  ]);
  const used = new Map<string, number>();
  for (const match of already) {
    if (match.orderItemId) {
      used.set(match.orderItemId, (used.get(match.orderItemId) ?? 0) + match.matchedQuantity);
    }
  }
  for (const row of waived) {
    if (row.orderItemId) {
      used.set(row.orderItemId, (used.get(row.orderItemId) ?? 0) + row.unpurchasedQuantity);
    }
  }
  const items: ExpectedItem[] = order.items.map((item) => ({
    id: item.id,
    memberId: item.memberId,
    itemName: item.itemName,
    menuItemId: item.menuItemId,
    selectedOptions: selectedOptions(item.selectedOptions),
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    remaining: item.quantity - (used.get(item.id) ?? 0),
  }));
  if (items.some((item) => item.remaining < 0)) throw conflict('Existing bill quantities are inconsistent');
  return { items, members: new Set(groupMembers.map((member) => member.id)) };
}
function receiptFrom(bill: BillRow): Receipt {
  return input(receiptSchema, {
    merchantName: bill.merchantName,
    billNumber: bill.billNumber,
    purchasedAt: bill.purchasedAt?.toISOString() ?? null,
    subtotal: Number(bill.subtotal),
    totalDiscount: Number(bill.totalDiscount),
    totalFee: Number(bill.totalFee),
    totalAmount: Number(bill.totalAmount),
    items: bill.items.map((item) => ({
      itemName: item.itemName,
      quantity: item.quantity,
      unitPrice: Number(item.unitPrice),
      totalAmount: Number(item.totalAmount),
    })),
  });
}
function matchesFrom(bill: BillRow): Match[] {
  return bill.items.flatMap((item, billIndex) =>
    item.matches.map((match) => ({
      billIndex,
      memberId: match.memberId,
      orderItemId: match.orderItemId,
      quantity: match.matchedQuantity,
    })),
  );
}
function publicBill(bill: BillRow) {
  const { imageKey, creationHash, reconcileStartedAt, items, adjustments, splits, ...rest } = bill;
  // Internal idempotency hash is not part of the public contract.
  void creationHash;
  return {
    ...rest,
    revision: bill.updatedAt.toISOString(),
    reconciliationRunning: Boolean(reconcileStartedAt && Date.now() - reconcileStartedAt.getTime() < timeout),
    subtotal: bill.subtotal.toString(),
    totalDiscount: bill.totalDiscount.toString(),
    totalFee: bill.totalFee.toString(),
    totalAmount: bill.totalAmount.toString(),
    imageUrl: imageKey ? '/api/plans/' + bill.planId + '/bills/' + bill.id + '/image' : null,
    splitStatus: splits.length
      ? bill.status === 'CONFIRMED'
        ? 'CONFIRMED'
        : 'READY'
      : bill.discrepancies.some((difference) => difference.type === 'TOTAL' || difference.type === 'MEMBER')
        ? 'BLOCKED'
        : 'PENDING',
    adjustments: adjustments.map((adjustment) => ({
      ...adjustment,
      amount: adjustment.amount.toString(),
      items: adjustment.items.map((item) => ({
        ...item,
        explicitAmount: item.explicitAmount?.toString() ?? null,
      })),
    })),
    splits: splits.map((split) => ({
      ...split,
      itemAmount: split.itemAmount.toString(),
      discountAmount: split.discountAmount.toString(),
      feeAmount: split.feeAmount.toString(),
      finalAmount: split.finalAmount.toString(),
      details: split.details.map((detail) => ({ ...detail, amount: detail.amount.toString() })),
      explanation: explainSplit(bill, split),
    })),
    items: items.map((item) => ({
      ...item,
      unitPrice: item.unitPrice.toString(),
      totalAmount: item.totalAmount.toString(),
      matches: item.matches.map((match) => ({
        ...match,
        confidence: match.confidence?.toString() ?? null,
        allocatedAmount: match.allocatedAmount.toString(),
      })),
    })),
  };
}
async function recordAiAttempt(tx: Tx, bill: BillRow, userId: string, groupId: string) {
  const attempts = await tx.billAiAttempt.count({
    where: { bill: { planId: bill.planId }, createdAt: { gte: new Date(Date.now() - 86400000) } },
  });
  if (attempts >= dailyAiLimit) throw new HttpError(429, 'bill_ai_rate_limit', 'Daily bill AI limit reached');
  const since = { gte: new Date(Date.now() - 86400000) };
  const [payerAttempts, groupAttempts] = await Promise.all([
    tx.billAiAttempt.count({ where: { bill: { paidBy: { userId } }, createdAt: since } }),
    tx.billAiAttempt.count({ where: { bill: { plan: { groupId } }, createdAt: since } }),
  ]);
  if (payerAttempts >= 100 || groupAttempts >= 200) {
    throw new HttpError(429, 'bill_ai_rate_limit', 'Daily user or group bill AI limit reached');
  }
  await tx.billAiAttempt.create({ data: { billId: bill.id } });
}
async function capacity(tx: Tx, planId: string) {
  if ((await tx.bill.count({ where: { planId, status: { not: 'DISCARDED' } } })) >= maxBills)
    throw conflict('Maximum 100 bills per plan');
  const recent = await tx.bill.count({
    where: { planId, createdAt: { gte: new Date(Date.now() - 86400000) } },
  });
  if (recent >= 200)
    throw new HttpError(429, 'bill_creation_rate_limit', 'Daily bill creation limit reached');
}
function diffData(billId: string, itemIds: string[], difference: Difference) {
  return {
    billId,
    billItemId: difference.billIndex === null ? null : itemIds[difference.billIndex],
    orderItemId: difference.orderItemId,
    type: difference.type,
    expectedValue: difference.expectedValue,
    actualValue: difference.actualValue,
  };
}
type OrderContext = Awaited<ReturnType<typeof orderContext>>;

function contextRevision(context: OrderContext) {
  return JSON.stringify({ items: context.items, members: [...context.members].sort() }, (_key, value) =>
    typeof value === 'bigint' ? value.toString() : value,
  );
}

function allocationFrom(bill: BillRow): Allocation {
  const discounts = bill.adjustments.filter((adjustment) => adjustment.type === 'DISCOUNT');
  if (!discounts.length) return defaultAllocation;
  const parts = discounts.map((discount) => {
    const method = discount.allocationMethod;
    if (method !== 'PROPORTIONAL' && method !== 'EQUAL') {
      throw conflict('Unsupported saved allocation; review bill again');
    }
    const billIndices =
      discount.scope === 'ALL'
        ? undefined
        : discount.items.map((item) => bill.items.findIndex((line) => line.id === item.billItemId));
    return { method: method as 'PROPORTIONAL' | 'EQUAL', billIndices, amount: Number(discount.amount) };
  });
  if (parts.length === 1) return { method: parts[0].method, billIndices: parts[0].billIndices };
  const multiple = parts.map((part) => {
    if (!part.billIndices) throw conflict('Unsupported overlapping discount scope');
    return { ...part, billIndices: part.billIndices };
  });
  return { method: 'PROPORTIONAL', discounts: multiple };
}

// Delete dependents before matches or bill items; confirmed bills never enter this path.
async function clearSplit(tx: Tx, billId: string) {
  await tx.billSplitDetail.deleteMany({ where: { billSplit: { billId } } });
  await tx.billSplit.deleteMany({ where: { billId } });
  await tx.billAdjustmentItem.deleteMany({ where: { adjustment: { billId } } });
  await tx.billAdjustment.deleteMany({ where: { billId } });
}

// Intake owns receipt fields and lines only. Replacing a draft invalidates prior matches.
async function saveReceipt(tx: Tx, bill: BillRow, receipt: Receipt) {
  assertCredentialFree(receipt);
  await clearSplit(tx, bill.id);
  await tx.billDiscrepancy.deleteMany({ where: { billId: bill.id } });
  await tx.billItemMatch.deleteMany({ where: { billItem: { billId: bill.id } } });
  await tx.billItem.deleteMany({ where: { billId: bill.id } });
  for (const [index, item] of receipt.items.entries()) {
    await tx.billItem.create({
      data: {
        billId: bill.id,
        itemName: item.itemName,
        quantity: item.quantity,
        unitPrice: BigInt(item.unitPrice),
        totalAmount: BigInt(item.totalAmount),
        // Stable order for receipt indices, even if several rows are inserted in one millisecond.
        createdAt: new Date(bill.createdAt.getTime() + index),
      },
    });
  }
  return tx.bill.update({
    where: { id: bill.id },
    data: {
      merchantName: receipt.merchantName,
      billNumber: receipt.billNumber,
      ...(receipt.purchasedAt !== undefined
        ? { purchasedAt: receipt.purchasedAt ? new Date(receipt.purchasedAt) : null }
        : {}),
      subtotal: BigInt(receipt.subtotal),
      totalDiscount: BigInt(receipt.totalDiscount),
      totalFee: BigInt(receipt.totalFee),
      totalAmount: BigInt(receipt.totalAmount),
      processingStatus: 'READY',
      reconcileStartedAt: null,
      updatedAt: nextRevision(bill),
    },
    include,
  });
}

// Reconciliation owns assignments, differences and draft split. Preserve OCR fields and item IDs.
async function saveReconciliation(
  tx: Tx,
  bill: BillRow,
  receipt: Receipt,
  context: OrderContext,
  matches: Match[],
  allocation: Allocation,
) {
  const differences = audit(receipt, context.items, context.members, matches);
  validateAllocation(receipt, allocation);
  const shares = differences.some(blocking) ? [] : billShares(receipt, matches, allocation);
  const itemIds = bill.items.map((item) => item.id);
  await clearSplit(tx, bill.id);
  await tx.billDiscrepancy.deleteMany({ where: { billId: bill.id } });
  await tx.billItemMatch.deleteMany({ where: { billItem: { billId: bill.id } } });
  const matchRows = matches.map((match) => ({
    id: randomUUID(),
    billItemId: itemIds[match.billIndex],
    orderItemId: match.orderItemId,
    memberId: match.memberId,
    matchedQuantity: match.quantity,
    allocatedAmount: BigInt(receipt.items[match.billIndex].unitPrice) * BigInt(match.quantity),
  }));
  if (matchRows.length) await tx.billItemMatch.createMany({ data: matchRows });
  const parts = discountParts(receipt, allocation).map((part) => ({
    ...part,
    id: part.amount ? randomUUID() : null,
  }));
  const discountShares = shares.length ? discountBreakdown(receipt, matches, allocation) : [];
  const feeId = receipt.totalFee ? randomUUID() : null;
  for (const part of parts) {
    if (!part.id) continue;
    const adjustmentId = part.id;
    await tx.billAdjustment.create({
      data: {
        id: adjustmentId,
        billId: bill.id,
        type: 'DISCOUNT',
        name: 'Receipt discount',
        amount: BigInt(part.amount),
        scope: part.billIndices ? 'SELECTED' : 'ALL',
        allocationMethod: part.method,
      },
    });
    if (part.billIndices) {
      await tx.billAdjustmentItem.createMany({
        data: part.billIndices.map((index) => ({
          adjustmentId,
          billItemId: itemIds[index],
        })),
      });
    }
  }
  if (feeId) {
    await tx.billAdjustment.create({
      data: {
        id: feeId,
        billId: bill.id,
        type: 'FEE',
        name: 'Receipt fee',
        amount: BigInt(receipt.totalFee),
        allocationMethod: receipt.subtotal === 0 ? 'EQUAL' : 'PROPORTIONAL',
      },
    });
  }
  if (shares.length) {
    const splitRows = shares.map((share) => ({ id: randomUUID(), billId: bill.id, ...share }));
    await tx.billSplit.createMany({ data: splitRows });
    const details: Prisma.BillSplitDetailCreateManyInput[] = [];
    for (const split of splitRows) {
      for (const [index, match] of matchRows.entries()) {
        if (match.memberId !== split.memberId) continue;
        details.push({
          billSplitId: split.id,
          billItemMatchId: match.id,
          type: 'ITEM',
          amount: match.allocatedAmount,
          explanation: receipt.items[matches[index].billIndex].itemName,
        });
      }
      for (const [index, part] of parts.entries()) {
        const amount = discountShares[index]?.get(split.memberId) ?? 0n;
        if (part.id && amount > 0n) {
          details.push({
            billSplitId: split.id,
            adjustmentId: part.id,
            type: 'DISCOUNT',
            amount,
            explanation: 'Receipt discount',
          });
        }
      }
      if (feeId && split.feeAmount > 0n) {
        details.push({
          billSplitId: split.id,
          adjustmentId: feeId,
          type: 'FEE',
          amount: split.feeAmount,
          explanation: 'Receipt fee',
        });
      }
    }
    await tx.billSplitDetail.createMany({ data: details });
  }
  if (differences.length) {
    await tx.billDiscrepancy.createMany({
      data: differences.map((difference) => diffData(bill.id, itemIds, difference)),
    });
  }
  return tx.bill.update({
    where: { id: bill.id },
    data: { updatedAt: nextRevision(bill), reconcileStartedAt: null },
    include,
  });
}
export async function createManualBill(userId: string, planId: string, body: unknown) {
  const parsed = input(createSchema, body);
  const { requestId, orderId, receipt, matches, allocation } = parsed;
  assertCredentialFree(parsed);
  if (!matches && allocation) throw badRequest('Set allocation when reconciling or assigning matches');
  const sortedMatches = matches?.map((match) => JSON.stringify(match)).sort();
  const policy = allocation ?? defaultAllocation;
  const indices = policy.billIndices?.slice().sort((a, b) => a - b);
  const hash = createHash('sha256')
    .update(
      JSON.stringify({
        orderId,
        receipt,
        matches: sortedMatches,
        method: policy.method,
        indices,
        ...(policy.discounts ? { discounts: policy.discounts } : {}),
      }),
    )
    .digest('hex');
  async function existingBill(tx: Tx, memberId: string) {
    const existing = await tx.bill.findUnique({ where: { id: requestId }, include });
    if (!existing) return null;
    if (
      existing.planId !== planId ||
      existing.orderId !== orderId ||
      existing.paidByMemberId !== memberId ||
      existing.sourceType !== 'MANUAL' ||
      existing.creationHash !== hash ||
      existing.status === 'DISCARDED'
    ) {
      throw conflict('Request ID already used', 'bill_request_conflict');
    }
    return publicBill(existing);
  }
  const create = () =>
    transaction(async (tx) => {
      const { plan, member } = await access(tx, userId, planId, true);
      const existing = await existingBill(tx, member.id);
      if (existing) return existing;
      await requireConfirmedOrder(tx, planId, orderId);
      await capacity(tx, planId);
      const bill = await tx.bill.create({
        data: {
          id: requestId,
          planId,
          orderId,
          paidByMemberId: member.id,
          sourceType: 'MANUAL',
          creationHash: hash,
        },
        include,
      });
      const saved = await saveReceipt(tx, bill, receipt);
      if (matches === undefined) return publicBill(saved);
      const context = await orderContext(tx, planId, orderId, plan.groupId);
      return publicBill(await saveReconciliation(tx, saved, receipt, context, matches, policy));
    });
  try {
    return await create();
  } catch (error) {
    if (!(error instanceof HttpError) || error.code !== 'bill_conflict') throw error;
    return transaction(async (tx) => {
      const { member } = await access(tx, userId, planId, true);
      const existing = await existingBill(tx, member.id);
      if (!existing) throw error;
      return existing;
    });
  }
}
export async function uploadBillImage(
  userId: string,
  planId: string,
  orderId: string,
  requestId: string,
  req: Request,
) {
  validId(requestId);
  await access(db, userId, planId, true);
  await requireConfirmedOrder(db, planId, orderId);
  const { bytes, contentType } = await readFormImage(req);
  if (contentType !== 'image/jpeg' && contentType !== 'image/png' && contentType !== 'image/webp') {
    throw badRequest('Unsupported bill image type', 'invalid_image');
  }
  const checksum = createHash('sha256').update(bytes).digest('hex');
  const imageKey = makeImageKey(planId, requestId, contentType, bytes.length, checksum, 'bills');
  verifyImage(imageKey, bytes);
  await transaction(async (tx) => {
    const { member } = await access(tx, userId, planId, true);
    await requireConfirmedOrder(tx, planId, orderId);
    const existing = await tx.bill.findUnique({ where: { id: requestId } });
    if (existing) {
      if (existing.planId !== planId || existing.orderId !== orderId || existing.imageKey !== imageKey) {
        throw conflict('Request ID already used');
      }
      if (existing.status !== 'DRAFT') throw conflict('Bill already confirmed');
      return;
    }
    const duplicate = await tx.bill.findFirst({
      where: { planId, status: { in: ['DRAFT', 'CONFIRMED'] }, imageKey: { contains: '-' + checksum + '.' } },
    });
    if (duplicate) throw conflict('Receipt image already attached to this plan', 'duplicate_bill_image');
    await capacity(tx, planId);
    await tx.bill.create({
      data: { id: requestId, planId, orderId, paidByMemberId: member.id, sourceType: 'IMAGE', imageKey },
    });
  });
  // Persist reservation before storage: same request ID and checksum can retry safely.
  await storage().write(imageKey, bytes);
  const current = await db.bill.findUnique({ where: { id: requestId }, select: { status: true } });
  if (current?.status === 'DISCARDED') {
    await removeDiscardedImage(imageKey);
    throw notFound('Bill not found');
  }
  return getBill(userId, planId, requestId);
}
export async function extractBill(userId: string, planId: string, billId: string) {
  const reserved = await transaction(async (tx) => {
    const { plan } = await access(tx, userId, planId, true);
    const bill = await findBill(tx, planId, billId);
    draft(bill);
    await requireConfirmedOrder(tx, planId, bill.orderId);
    if (!bill.imageKey || bill.sourceType !== 'IMAGE') throw badRequest('Bill has no receipt image');
    if (bill.processingStatus === 'READY') throw conflict('Bill already extracted; use review');
    if (bill.processingStatus === 'PROCESSING' && Date.now() - bill.updatedAt.getTime() < timeout) {
      throw conflict('Bill extraction already running');
    }
    await recordAiAttempt(tx, bill, userId, plan.groupId);
    const revision = nextRevision(bill);
    await tx.bill.update({
      where: { id: bill.id },
      data: { processingStatus: 'PROCESSING', updatedAt: revision },
    });
    return { imageKey: bill.imageKey, revision };
  });
  try {
    const receipt = await readReceipt(await storage().read(reserved.imageKey));
    return await transaction(async (tx) => {
      await access(tx, userId, planId, true);
      const bill = await findBill(tx, planId, billId);
      draft(bill, reserved.revision.toISOString());
      if (bill.processingStatus !== 'PROCESSING' || Date.now() - bill.updatedAt.getTime() >= timeout) {
        throw conflict('Extraction reservation lost');
      }
      await requireConfirmedOrder(tx, planId, bill.orderId);
      return publicBill(await saveReceipt(tx, bill, receipt));
    });
  } catch (error) {
    await db.bill.updateMany({
      where: {
        id: billId,
        planId,
        status: 'DRAFT',
        processingStatus: 'PROCESSING',
        updatedAt: reserved.revision,
      },
      data: { processingStatus: 'FAILED' },
    });
    throw error;
  }
}
export async function reconcileBill(userId: string, planId: string, billId: string, body: unknown) {
  const { expectedRevision, allocation, overwrite } = input(reconcileSchema, body);
  const prepared = await transaction(async (tx) => {
    const { plan } = await access(tx, userId, planId, 'revision');
    const bill = await findBill(tx, planId, billId);
    purchasesOpen(plan, bill);
    draft(bill, expectedRevision);
    ready(bill);
    if (bill.reconcileStartedAt && Date.now() - bill.reconcileStartedAt.getTime() < timeout) {
      throw conflict('Bill reconciliation already running', 'bill_ai_running');
    }
    const hasResults = bill.items.some((item) => item.matches.length) || bill.discrepancies.length > 0;
    if (hasResults && !overwrite) {
      throw conflict('Explicit overwrite required for existing reconciliation', 'bill_overwrite_required');
    }
    await recordAiAttempt(tx, bill, userId, plan.groupId);
    const reservation = new Date(Math.max(Date.now(), (bill.reconcileStartedAt?.getTime() ?? 0) + 1));
    await tx.bill.update({
      where: { id: billId },
      data: { reconcileStartedAt: reservation, updatedAt: bill.updatedAt },
    });
    const context = await orderContext(tx, planId, bill.orderId, plan.groupId, bill.previousBillId);
    return {
      reservation,
      receipt: receiptFrom(bill),
      items: context.items.filter((item) => context.members.has(item.memberId)),
      contextRevision: contextRevision(context),
    };
  });
  try {
    const suggestions = await suggestReceiptMatches(prepared.receipt, prepared.items);
    return await transaction(async (tx) => {
      const { plan } = await access(tx, userId, planId, 'revision');
      const bill = await findBill(tx, planId, billId);
      purchasesOpen(plan, bill);
      draft(bill, expectedRevision);
      ready(bill);
      if (
        bill.reconcileStartedAt?.getTime() !== prepared.reservation.getTime() ||
        Date.now() - prepared.reservation.getTime() >= timeout
      ) {
        throw conflict('Reconciliation reservation expired', 'bill_ai_running');
      }
      const context = await orderContext(tx, planId, bill.orderId, plan.groupId, bill.previousBillId);
      if (contextRevision(context) !== prepared.contextRevision) {
        throw conflict('Order coverage changed; reconcile again', 'bill_revision_conflict');
      }
      const policy = allocation ?? allocationFrom(bill);
      const matches = proposeMatches(prepared.receipt, context.items, context.members, suggestions, policy);
      return publicBill(await saveReconciliation(tx, bill, prepared.receipt, context, matches, policy));
    });
  } catch (error) {
    await db.bill
      .updateMany({
        where: {
          id: billId,
          planId,
          status: 'DRAFT',
          reconcileStartedAt: prepared.reservation,
          updatedAt: new Date(expectedRevision),
        },
        data: { reconcileStartedAt: null, updatedAt: new Date(expectedRevision) },
      })
      .catch(() => undefined);
    throw error;
  }
}
export async function editBill(userId: string, planId: string, billId: string, body: unknown) {
  const { expectedRevision, receipt, matches, allocation } = input(editSchema, body);
  return transaction(async (tx) => {
    const { plan } = await access(tx, userId, planId, 'revision');
    const bill = await findBill(tx, planId, billId);
    purchasesOpen(plan, bill);
    draft(bill, expectedRevision);
    if (bill.processingStatus === 'PROCESSING' && Date.now() - bill.updatedAt.getTime() < timeout) {
      throw conflict('Bill extraction already running');
    }
    const context = await orderContext(tx, planId, bill.orderId, plan.groupId, bill.previousBillId);
    const previous = allocationFrom(bill);
    if (
      !allocation &&
      (previous.billIndices || previous.discounts) &&
      receipt.totalDiscount > 0 &&
      JSON.stringify(receipt.items) !== JSON.stringify(receiptFrom(bill).items)
    ) {
      throw badRequest('Reselect discount items after editing receipt lines', 'invalid_bill_allocation');
    }
    const policy = allocation ?? (receipt.totalDiscount ? previous : defaultAllocation);
    const saved = await saveReceipt(tx, bill, receipt);
    return publicBill(await saveReconciliation(tx, saved, receipt, context, matches, policy));
  });
}
function fingerprint(difference: {
  billItemId?: string | null;
  orderItemId: string | null;
  type: string;
  expectedValue: unknown;
  actualValue: unknown;
}) {
  return JSON.stringify([
    difference.billItemId ?? null,
    difference.orderItemId,
    difference.type,
    difference.expectedValue,
    difference.actualValue,
  ]);
}
export async function confirmBill(userId: string, planId: string, billId: string, body: unknown) {
  const { expectedRevision, resolutions, duplicateReview } = input(confirmSchema, body);
  assertCredentialFree({ resolutions, duplicateReview });
  return transaction(async (tx) => {
    const { plan, member } = await access(tx, userId, planId);
    const bill = await findBill(tx, planId, billId);
    if (plan.buyerMemberId !== member.id) {
      throw new HttpError(403, 'buyer_required', 'Only the buyer can change bills');
    }
    if (bill.status === 'CONFIRMED') return publicBill(bill);
    await access(tx, userId, planId, 'revision');
    purchasesOpen(plan, bill);
    // A revision moves money between members: serialize with payments before reading what was paid.
    if (bill.previousBillId) await lockGroup(tx as Prisma.TransactionClient, plan.groupId);
    draft(bill, expectedRevision);
    ready(bill);
    if (bill.reconcileStartedAt && Date.now() - bill.reconcileStartedAt.getTime() < timeout) {
      throw conflict('Bill reconciliation already running', 'bill_ai_running');
    }
    const context = await orderContext(tx, planId, bill.orderId, plan.groupId, bill.previousBillId);
    if (!context.members.has(bill.paidByMemberId)) {
      throw conflict(
        'Bill payer is no longer active; restore membership or discard bill',
        'bill_payer_inactive',
      );
    }
    const matches = matchesFrom(bill);
    if (!matches.length && !bill.discrepancies.length) {
      throw conflict(
        'Reconcile the bill or assign its items manually before confirming',
        'bill_reconcile_required',
      );
    }
    const differences = audit(receiptFrom(bill), context.items, context.members, matches);
    if (differences.some(blocking)) {
      throw conflict('Correct totals and assign all receipt quantities before confirming');
    }
    const expected = billShares(receiptFrom(bill), matches, allocationFrom(bill));
    if (
      !bill.splits.length ||
      bill.splits.length !== expected.length ||
      expected.some((share) => {
        const split = bill.splits.find((row) => row.memberId === share.memberId);
        return (
          !split ||
          split.itemAmount !== share.itemAmount ||
          split.discountAmount !== share.discountAmount ||
          split.feeAmount !== share.feeAmount ||
          split.finalAmount !== share.finalAmount
        );
      })
    ) {
      throw conflict('Calculate and review the split before confirming', 'bill_split_required');
    }
    const adjustmentTotals = (type: string) =>
      bill.adjustments.filter((row) => row.type === type).reduce((sum, row) => sum + row.amount, 0n);
    const invalidDetails = bill.splits.some((split) => {
      const total = (type: string) =>
        split.details.filter((row) => row.type === type).reduce((sum, row) => sum + row.amount, 0n);
      return (
        total('ITEM') !== split.itemAmount ||
        total('DISCOUNT') !== split.discountAmount ||
        total('FEE') !== split.feeAmount
      );
    });
    if (
      invalidDetails ||
      adjustmentTotals('DISCOUNT') !== bill.totalDiscount ||
      adjustmentTotals('FEE') !== bill.totalFee
    ) {
      throw conflict(
        'Split explanations or adjustments are inconsistent; review again',
        'bill_split_required',
      );
    }
    const itemIds = bill.items.map((item) => item.id);
    const current = differences
      .map((difference) => fingerprint(diffData(bill.id, itemIds, difference)))
      .sort();
    const previous = bill.discrepancies.map(fingerprint).sort();
    if (JSON.stringify(current) !== JSON.stringify(previous)) {
      throw conflict('Order coverage changed; review bill again', 'bill_revision_conflict');
    }
    const reasons = new Map(resolutions.map((resolution) => [resolution.discrepancyId, resolution]));
    if (
      reasons.size !== resolutions.length ||
      reasons.size !== bill.discrepancies.length ||
      bill.discrepancies.some((difference) => !reasons.has(difference.id))
    ) {
      throw conflict('Explicitly resolve all bill discrepancies before confirming');
    }
    const candidates = await duplicateReceiptCandidates(tx, bill, plan.groupId);
    if (candidates.some((candidate) => candidate.definite)) {
      throw conflict('This receipt is already confirmed', 'duplicate_bill');
    }
    const suspectIds = candidates.map((candidate) => candidate.id).sort();
    const reviewedIds = [...(duplicateReview?.ids ?? [])].sort();
    if (JSON.stringify(suspectIds) !== JSON.stringify(reviewedIds)) {
      throw conflict('Review possible duplicate receipts via GET bill details', 'duplicate_bill_review');
    }
    const now = new Date();
    for (const difference of bill.discrepancies) {
      const resolution = reasons.get(difference.id)!;
      const missing =
        difference.type === 'QUANTITY' && difference.billItemId === null && difference.orderItemId;
      if (resolution.notPurchased && !missing) {
        throw badRequest('Only missing order quantities can be marked not purchased');
      }
      const waived = resolution.notPurchased
        ? Number(difference.expectedValue) - Number(difference.actualValue)
        : 0;
      await tx.billDiscrepancy.update({
        where: { id: difference.id },
        data: {
          status: 'RESOLVED',
          resolution: { reason: resolution.reason, notPurchased: resolution.notPurchased ?? false },
          unpurchasedQuantity: waived,
          resolvedByMemberId: member.id,
          resolvedAt: now,
        },
      });
    }
    await tx.billItemMatch.updateMany({
      where: { billItem: { billId } },
      data: { status: 'CONFIRMED' },
    });
    await tx.billAdjustment.updateMany({
      where: { billId },
      data: { status: 'CONFIRMED', confirmedByMemberId: member.id },
    });
    // Before this bill is CONFIRMED, while the view still shows what was paid on the old one.
    const revised = bill.previousBillId ? await supersede(tx, bill, member.id, plan.groupId) : null;
    const confirmed = await tx.bill.update({
      where: { id: billId },
      data: {
        status: 'CONFIRMED',
        confirmedByMemberId: member.id,
        confirmedAt: now,
        reconcileStartedAt: null,
        duplicateReview: duplicateReview ?? Prisma.JsonNull,
        updatedAt: nextRevision(bill),
      },
      include,
    });
    // Now that the new version counts, expire payment requests for amounts that changed.
    if (revised) await afterBillRevised(tx as Prisma.TransactionClient, revised);
    await tx.plan.update({
      where: { id: planId },
      data: { updatedAt: new Date(Math.max(Date.now(), plan.updatedAt.getTime() + 1)) },
    });
    return publicBill(confirmed);
  });
}
/**
 * DB-04: after a revision is confirmed, the bill it replaces becomes SUPERSEDED. Each member's new
 * share points at their old one (previous_split_id), so money already received carries over and an
 * overpaid share turns into a debt the other way. A member dropped from the new version who had paid
 * something keeps a zero share, so that money is owed back instead of disappearing.
 */
async function supersede(tx: Tx, bill: BillRow, memberId: string, groupId: string) {
  const old = await tx.bill.findFirst({
    where: { id: bill.previousBillId!, planId: bill.planId },
    include: { splits: true },
  });
  if (!old || old.status !== 'CONFIRMED') {
    throw conflict('The bill this revision replaces is no longer current', 'bill_revision_stale');
  }
  const settled = new Map(
    (
      await tx.$queryRaw<{ bill_split_id: string; settled_amount: bigint }[]>(
        Prisma.sql`SELECT bill_split_id, settled_amount FROM v_outstanding_debts WHERE bill_id = ${old.id}::uuid`,
      )
    ).map((row) => [row.bill_split_id, row.settled_amount]),
  );
  await tx.bill.update({ where: { id: old.id }, data: { status: 'SUPERSEDED' } });
  for (const previous of old.splits) {
    const current = bill.splits.find((split) => split.memberId === previous.memberId);
    if (current) {
      await tx.billSplit.update({ where: { id: current.id }, data: { previousSplitId: previous.id } });
    } else if ((settled.get(previous.id) ?? 0n) !== 0n) {
      await tx.billSplit.create({
        data: {
          billId: bill.id,
          memberId: previous.memberId,
          previousSplitId: previous.id,
          itemAmount: 0n,
          finalAmount: 0n,
        },
      });
    }
  }
  const actor = await tx.groupMember.findUnique({
    where: { id: memberId },
    select: { user: { select: { displayName: true } } },
  });
  const name = bill.merchantName ?? 'hóa đơn';
  const totals =
    old.totalAmount === bill.totalAmount
      ? `tổng vẫn ${formatVnd(bill.totalAmount)}`
      : `tổng ${formatVnd(old.totalAmount)} → ${formatVnd(bill.totalAmount)}`;
  return {
    groupId,
    planId: bill.planId,
    content: `${actor?.user.displayName ?? 'Người trả'} đã sửa ${name} (lần ${bill.version}), ${totals}. Công nợ đã được tính lại, giữ nguyên số tiền đã trả.`,
    metadata: { kind: 'BILL_REVISED', billId: bill.id, previousBillId: old.id, version: bill.version },
  };
}

/**
 * DB-04: "Sửa bill" on a confirmed bill. Creates a draft copy (same receipt, assignments and discount
 * choice) that goes through the usual review and confirm. The confirmed bill stays current until then.
 * Calling again for a bill that already has an open revision returns that draft.
 */
export async function reviseBill(userId: string, planId: string, billId: string, body: unknown) {
  const { expectedRevision, requestId } = input(reviseSchema, body);
  return transaction(async (tx) => {
    const { plan } = await access(tx, userId, planId, 'revision');
    const bill = await findBill(tx, planId, billId);
    if (bill.nextBill?.status === 'DRAFT') {
      return publicBill(await findBill(tx, planId, bill.nextBill.id));
    }
    if (bill.status !== 'CONFIRMED')
      throw conflict('Only confirmed bills can be revised', 'bill_not_confirmed');
    if (expectedRevision !== bill.updatedAt.toISOString()) {
      throw conflict('Bill revision changed; refresh before editing', 'bill_revision_conflict');
    }
    if (await tx.bill.findUnique({ where: { id: requestId }, select: { id: true } })) {
      throw conflict('Request ID already used', 'bill_request_conflict');
    }
    await capacity(tx, planId);
    const created = await tx.bill.create({
      data: {
        id: requestId,
        planId,
        orderId: bill.orderId,
        paidByMemberId: bill.paidByMemberId,
        sourceType: bill.sourceType,
        imageKey: bill.imageKey,
        previousBillId: bill.id,
        version: bill.version + 1,
      },
      include,
    });
    // Keep when the bill was paid: a revision corrects it, it is not a new purchase.
    const paidAt = bill.purchasedAt ?? bill.confirmedAt;
    const receipt = { ...receiptFrom(bill), purchasedAt: paidAt?.toISOString() ?? null };
    const saved = await saveReceipt(tx, created, receipt);
    const context = await orderContext(tx, planId, bill.orderId, plan.groupId, bill.id);
    const draftBill = await saveReconciliation(
      tx,
      saved,
      receipt,
      context,
      matchesFrom(bill),
      allocationFrom(bill),
    );
    // Carry the reasons given last time to the same differences, so an unchanged bill needs no new answers.
    const reasons = new Map(
      bill.discrepancies.map((row) => [
        JSON.stringify([row.orderItemId, row.type, row.expectedValue, row.actualValue]),
        row.resolution,
      ]),
    );
    for (const row of draftBill.discrepancies) {
      const reason = reasons.get(
        JSON.stringify([row.orderItemId, row.type, row.expectedValue, row.actualValue]),
      );
      if (reason) await tx.billDiscrepancy.update({ where: { id: row.id }, data: { resolution: reason } });
    }
    return publicBill(await findBill(tx, planId, created.id));
  });
}
async function removeDiscardedImage(imageKey: string | null) {
  if (!imageKey) return true;
  try {
    await storage().remove(imageKey);
    return true;
  } catch {
    // DB tombstone remains authoritative; repeated discard retries cleanup.
    return false;
  }
}

// Keep a tombstone to invalidate old request IDs and in-flight AI reservations.
export async function discardBill(userId: string, planId: string, billId: string, expectedRevision?: string) {
  validId(billId);
  const imageKey = await transaction(async (tx) => {
    const { plan, member } = await access(tx, userId, planId);
    const bill = await tx.bill.findFirst({ where: { id: billId, planId }, include });
    if (!bill) throw notFound('Bill not found');
    if (
      bill.status === 'DISCARDED' &&
      (member.id === plan.buyerMemberId || member.id === bill.paidByMemberId)
    ) {
      return bill.imageKey;
    }
    await access(tx, userId, planId, 'revision');
    purchasesOpen(plan, bill);
    draft(bill, expectedRevision);
    await clearSplit(tx, billId);
    await tx.billDiscrepancy.deleteMany({ where: { billId } });
    await tx.billItemMatch.deleteMany({ where: { billItem: { billId } } });
    await tx.billItem.deleteMany({ where: { billId } });
    await tx.bill.update({
      where: { id: billId },
      // Free previous_bill_id (unique) so the confirmed bill can be revised again.
      data: {
        status: 'DISCARDED',
        previousBillId: null,
        reconcileStartedAt: null,
        updatedAt: nextRevision(bill),
      },
    });
    return bill.imageKey;
  });
  // Revisions share the receipt image with the bill they revise; keep it while any version uses it.
  const shared =
    imageKey &&
    (await db.bill.count({ where: { imageKey, id: { not: billId }, status: { not: 'DISCARDED' } } }));
  const cleaned = shared ? true : await removeDiscardedImage(imageKey);
  return { discarded: true, cleanupPending: !cleaned };
}
export async function listBills(userId: string, planId: string) {
  await access(db, userId, planId);
  const bills = await db.bill.findMany({
    // Older versions of a revised bill stay readable by ID but leave the list.
    where: { planId, status: { notIn: ['DISCARDED', 'SUPERSEDED'] } },
    include,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  return { bills: bills.map(publicBill) };
}
export async function getBill(userId: string, planId: string, billId: string) {
  const { plan } = await access(db, userId, planId);
  const bill = await findBill(db, planId, billId);
  const duplicateCandidates =
    bill.status === 'DRAFT' && bill.processingStatus === 'READY'
      ? await duplicateReceiptCandidates(db, bill, plan.groupId)
      : [];
  const view = publicBill(bill);
  const settlement = bill.status === 'CONFIRMED' ? await splitSettlement(bill.id) : new Map();
  return {
    ...view,
    duplicateCandidates,
    // PM-04 / screen 18: what each member still owes the payer for this bill. The payer's own share has none.
    splits: view.splits.map((split) => {
      const row = settlement.get(split.id);
      return {
        ...split,
        settledAmount: row ? row.settled.toString() : null,
        outstandingAmount: row ? row.outstanding.toString() : null,
      };
    }),
  };
}

/** Settled and outstanding amounts per split, from the same view the debt pages use. */
async function splitSettlement(billId: string) {
  const rows = await db.$queryRaw<
    { bill_split_id: string; settled_amount: bigint; outstanding_amount: bigint }[]
  >(
    Prisma.sql`SELECT bill_split_id, settled_amount, outstanding_amount FROM v_outstanding_debts WHERE bill_id = ${billId}::uuid`,
  );
  return new Map(
    rows.map((row) => [
      row.bill_split_id,
      { settled: row.settled_amount, outstanding: row.outstanding_amount },
    ]),
  );
}
export async function getBillImage(userId: string, planId: string, billId: string) {
  await access(db, userId, planId);
  const bill = await findBill(db, planId, billId);
  if (!bill.imageKey) throw notFound('Bill image not found');
  return storage().read(bill.imageKey);
}
