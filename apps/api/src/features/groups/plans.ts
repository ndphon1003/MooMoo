import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { conflict, HttpError, notFound } from '@/lib/http';
import { ORDER_RESERVATION_TTL_MS } from '@/lib/order-processing';
import { coverageSelect, purchaseCoverage } from '@/lib/purchase-coverage';
import { requireGroupMember } from '@/features/users';
import { appendGroupMessage, lockGroupChat } from './chat';
import { cancelUnpurchasedInput, chatId, completePurchasesInput, parseGroupInput, planInput } from './schema';

export function createPlanInput(body: Record<string, unknown>) {
  return parseGroupInput(planInput, body, 'Invalid plan');
}

// The active stage ignores failed/expired drafts; the latest attempt remains visible separately.
export function stageOrderWhere(): Prisma.OrderWhereInput {
  return {
    OR: [
      { status: 'CONFIRMED' },
      {
        status: 'DRAFT',
        OR: [
          { processingStatus: 'READY' },
          {
            processingStatus: 'PROCESSING',
            updatedAt: { gte: new Date(Date.now() - ORDER_RESERVATION_TTL_MS) },
          },
        ],
      },
    ],
  };
}
const planSelect = () =>
  ({
    id: true,
    groupId: true,
    createdByMemberId: true,
    buyerMemberId: true,
    title: true,
    status: true,
    purchasesClosedAt: true,
    purchaseClosure: true,
    createdAt: true,
    updatedAt: true,
    menus: {
      where: { processingStatus: 'READY', items: { some: { isAvailable: true } } },
      select: { id: true },
      take: 1,
    },
    orders: {
      where: stageOrderWhere(),
      orderBy: { version: 'desc' },
      select: {
        id: true,
        version: true,
        status: true,
        processingStatus: true,
        updatedAt: true,
        items: { select: coverageSelect },
      },
    },
    bills: {
      where: { status: { in: ['DRAFT', 'CONFIRMED'] } },
      select: { status: true },
    },
  }) satisfies Prisma.PlanSelect;

type PlanRow = Prisma.PlanGetPayload<{ select: ReturnType<typeof planSelect> }>;
type ActivityDb = {
  [Table in 'menu' | 'planMenuImage' | 'order' | 'bill' | 'paymentRequest' | 'planMessage']: Pick<
    Prisma.TransactionClient[Table],
    'groupBy'
  >;
};

export function planStage(input: {
  hasMenu: boolean;
  orderStatus?: string;
  billStatuses?: string[];
  remainingQuantity?: number;
}) {
  const bills = input.billStatuses ?? [];
  if (bills.includes('DRAFT')) return 'BILL_ADDED';
  if (bills.length && bills.every((status) => status === 'CONFIRMED')) {
    return input.remainingQuantity ? 'BILL_ADDED' : 'BILL_CONFIRMED';
  }
  if (input.orderStatus === 'CONFIRMED') return 'ORDER_CONFIRMED';
  if (input.hasMenu || input.orderStatus === 'DRAFT') return 'ORDERING';
  return 'NO_MENU';
}

// One aggregate per child table, regardless of how many plans are listed.
export async function activityByPlan(tx: ActivityDb, planIds: string[]) {
  const activity = new Map<string, number>();
  if (!planIds.length) return activity;
  const where = { planId: { in: planIds } };
  const [menus, images, orders, bills, payments, messages] = await Promise.all([
    tx.menu.groupBy({ by: ['planId'], where, _max: { updatedAt: true } }),
    tx.planMenuImage.groupBy({ by: ['planId'], where, _max: { createdAt: true } }),
    tx.order.groupBy({ by: ['planId'], where, _max: { updatedAt: true } }),
    tx.bill.groupBy({ by: ['planId'], where, _max: { updatedAt: true } }),
    tx.paymentRequest.groupBy({ by: ['planId'], where, _max: { updatedAt: true } }),
    tx.planMessage.groupBy({ by: ['planId'], where, _max: { createdAt: true } }),
  ]);
  const record = (id: string | null, date: Date | null) => {
    if (id && date) activity.set(id, Math.max(activity.get(id) ?? 0, date.getTime()));
  };
  for (const group of [menus, orders, bills, payments]) {
    for (const row of group) record(row.planId, row._max.updatedAt);
  }
  for (const row of images) record(row.planId, row._max.createdAt);
  for (const row of messages) record(row.planId, row._max.createdAt);
  return activity;
}

function publicPlan(row: PlanRow, latestChildActivity = 0) {
  const lastActivityAt = new Date(Math.max(row.updatedAt.getTime(), latestChildActivity));
  const confirmed = row.orders.find((order) => order.status === 'CONFIRMED');
  const coverage = confirmed ? purchaseCoverage(confirmed.items) : null;
  if ((row.status === 'CANCELLED' || row.purchasesClosedAt) && coverage) {
    coverage.unpurchased += coverage.remaining;
    coverage.remaining = 0;
  }
  return {
    id: row.id,
    groupId: row.groupId,
    createdByMemberId: row.createdByMemberId,
    buyerMemberId: row.buyerMemberId,
    title: row.title,
    status: row.status,
    stage: planStage({
      hasMenu: row.menus.length > 0,
      orderStatus: row.orders[0]?.status,
      billStatuses: row.bills.map((bill) => bill.status),
      remainingQuantity: coverage?.remaining,
    }),
    coverage,
    purchasesClosedAt: row.purchasesClosedAt,
    purchaseClosure: row.purchaseClosure,
    purchaseRevision: row.updatedAt.toISOString(),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastActivityAt,
  };
}

export async function createPlan(userId: string, groupId: string, body: Record<string, unknown>) {
  const input = createPlanInput(body);
  return db.$transaction(async (tx) => {
    await requireGroupMember(userId, groupId, tx);
    await lockGroupChat(tx, groupId);
    const member = await requireGroupMember(userId, groupId, tx);
    if (input.clientRequestId) {
      const existing = await tx.plan.findUnique({
        where: { id: input.clientRequestId },
        select: planSelect(),
      });
      if (existing) {
        if (
          existing.groupId !== member.groupId ||
          existing.createdByMemberId !== member.id ||
          existing.title !== input.title
        ) {
          throw conflict('Plan request ID already used');
        }
        const activity = await activityByPlan(tx, [existing.id]);
        return publicPlan(existing, activity.get(existing.id));
      }
    }
    const row = await tx.plan.create({
      data: {
        id: input.clientRequestId,
        groupId,
        title: input.title,
        createdByMemberId: member.id,
        buyerMemberId: member.id,
      },
      select: planSelect(),
    });
    await appendGroupMessage(tx, {
      groupId,
      senderMemberId: member.id,
      type: 'PLAN',
      content: row.title,
      planId: row.id,
    });
    if (!input.openingMessage) return publicPlan(row);
    const opening = await tx.planMessage.create({
      data: { planId: row.id, senderMemberId: member.id, content: input.openingMessage },
      select: { createdAt: true },
    });
    return publicPlan(row, opening.createdAt.getTime());
  });
}

export async function listPlans(userId: string, groupId: string) {
  return db.$transaction(
    async (tx) => {
      await requireGroupMember(userId, groupId, tx);
      const rows = await tx.plan.findMany({
        where: { groupId },
        select: planSelect(),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      const activity = await activityByPlan(
        tx,
        rows.map((row) => row.id),
      );
      const plans = rows.map((row) => publicPlan(row, activity.get(row.id)));
      return plans.sort((a, b) => b.lastActivityAt.getTime() - a.lastActivityAt.getTime());
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

/**
 * Active plans of several groups with their computed stage, for "Việc cần làm" on Home (DS-02).
 * The caller has already checked membership of [groupIds].
 */
export async function activePlans(groupIds: string[]) {
  if (!groupIds.length) return [];
  const rows = await db.plan.findMany({
    where: { groupId: { in: groupIds }, status: 'ACTIVE' },
    select: planSelect(),
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
  });
  return rows.map((row) => ({
    id: row.id,
    groupId: row.groupId,
    title: row.title,
    stage: publicPlan(row).stage,
    coverage: publicPlan(row).coverage,
    updatedAt: row.updatedAt,
  }));
}

export async function getPlan(userId: string, planId: string) {
  if (!chatId.safeParse(planId).success) throw notFound('Plan not found');
  return db.$transaction(
    async (tx) => {
      const row = await tx.plan.findUnique({
        where: { id: planId },
        select: {
          ...planSelect(),
          group: { select: { name: true, aiConsent: true } },
          _count: { select: { messages: { where: { type: 'USER' } } } },
        },
      });
      if (!row) throw notFound('Plan not found');
      const member = await requireGroupMember(userId, row.groupId, tx);
      const activity = await activityByPlan(tx, [row.id]);
      const [order, confirmed] = await Promise.all([
        tx.order.findFirst({
          where: { planId, status: { not: 'SUPERSEDED' } },
          orderBy: { version: 'desc' },
          select: {
            id: true,
            version: true,
            status: true,
            processingStatus: true,
            updatedAt: true,
            lastProcessedMessageId: true,
            orderMenus: { orderBy: { menuId: 'asc' }, select: { menuId: true } },
          },
        }),
        tx.order.findFirst({
          where: { planId, status: 'CONFIRMED' },
          orderBy: { version: 'desc' },
          select: { id: true, version: true },
        }),
      ]);
      const expired =
        order?.status === 'DRAFT' &&
        order.processingStatus === 'PROCESSING' &&
        order.updatedAt.getTime() < Date.now() - ORDER_RESERVATION_TTL_MS;
      const [latestMessage, readyMenus] = await Promise.all([
        tx.planMessage.findFirst({
          where: { planId, type: 'USER' },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { id: true },
        }),
        tx.menu.findMany({
          where: { planId, processingStatus: 'READY' },
          orderBy: { id: 'asc' },
          select: { id: true },
        }),
      ]);
      const needsRegeneration =
        order?.status === 'DRAFT' &&
        (order.processingStatus === 'PENDING' ||
          (order.processingStatus === 'READY' &&
            (order.lastProcessedMessageId !== (latestMessage?.id ?? null) ||
              JSON.stringify(order.orderMenus.map((entry) => entry.menuId)) !==
                JSON.stringify(readyMenus.map((menu) => menu.id)))));
      return {
        ...publicPlan(row, activity.get(row.id)),
        groupName: row.group.name,
        aiConsent: row.group.aiConsent,
        canChangeAiConsent: member.role === 'OWNER',
        myMemberId: member.id,
        userMessageCount: row._count.messages,
        confirmedOrderId: confirmed?.id ?? null,
        confirmedOrderVersion: confirmed?.version ?? null,
        orderId: order?.id ?? null,
        orderVersion: order?.version ?? null,
        orderStatus: order?.status ?? null,
        orderNeedsRegeneration: Boolean(needsRegeneration),
        orderProcessingStatus: expired ? 'FAILED' : (order?.processingStatus ?? null),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

// Explicitly close an entirely unpurchased plan. Never cancel a plan with a live receipt.
export async function cancelUnpurchasedPlan(userId: string, planId: string, body: unknown) {
  if (!chatId.safeParse(planId).success) throw notFound('Plan not found');
  const { reason } = parseGroupInput(cancelUnpurchasedInput, body, 'Confirm no items were purchased');
  try {
    return await db.$transaction(
      async (tx) => {
        const plan = await tx.plan.findUnique({ where: { id: planId } });
        if (!plan) throw notFound('Plan not found');
        const member = await requireGroupMember(userId, plan.groupId, tx);
        if (member.id !== plan.buyerMemberId) {
          throw new HttpError(403, 'buyer_required', 'Only the buyer can cancel the plan');
        }
        if (plan.status === 'CANCELLED') return { status: plan.status };
        if (plan.status !== 'ACTIVE') throw conflict('Plan is not active');
        const bills = await tx.bill.count({ where: { planId, status: { not: 'DISCARDED' } } });
        if (bills) throw conflict('Resolve or discard all bills before cancelling an unpurchased plan');
        const updated = await tx.plan.update({ where: { id: planId }, data: { status: 'CANCELLED' } });
        await tx.planMessage.create({
          data: {
            planId,
            senderMemberId: member.id,
            type: 'SYSTEM',
            content: 'Plan cancelled: no items purchased.',
            metadata: { reason },
          },
        });
        return { status: updated.status };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
      throw conflict('Plan changed concurrently; refresh and retry', 'plan_conflict');
    }
    throw error;
  }
}

// Close purchases independently from settlement; never rewrite confirmed receipts.
export async function completePurchases(userId: string, planId: string, body: unknown) {
  if (!chatId.safeParse(planId).success) throw notFound('Plan not found');
  const { reason, expectedRevision } = parseGroupInput(
    completePurchasesInput,
    body,
    'Review remaining purchases',
  );
  try {
    return await db.$transaction(
      async (tx) => {
        const plan = await tx.plan.findUnique({ where: { id: planId } });
        if (!plan) throw notFound('Plan not found');
        const member = await requireGroupMember(userId, plan.groupId, tx);
        if (member.id !== plan.buyerMemberId) {
          throw new HttpError(403, 'buyer_required', 'Only the buyer can close purchases');
        }
        if (plan.purchasesClosedAt) {
          return { purchasesClosedAt: plan.purchasesClosedAt, purchaseClosure: plan.purchaseClosure };
        }
        if (plan.status !== 'ACTIVE') throw conflict('Plan is not active');
        if (plan.updatedAt.toISOString() !== expectedRevision) {
          throw conflict('Plan changed; review again', 'plan_revision_conflict');
        }
        const [drafts, bills, order] = await Promise.all([
          tx.bill.count({ where: { planId, status: 'DRAFT' } }),
          tx.bill.count({ where: { planId, status: 'CONFIRMED' } }),
          tx.order.findFirst({
            where: { planId, status: 'CONFIRMED' },
            include: { items: { select: coverageSelect } },
          }),
        ]);
        if (drafts || !bills || !order) {
          throw conflict('Confirm or discard drafts; use cancellation when nothing was purchased');
        }
        const remaining = order.items.flatMap((item) => {
          const quantity = purchaseCoverage([item]).remaining;
          return quantity ? [{ orderItemId: item.id, quantity }] : [];
        });
        const updated = await tx.plan.update({
          where: { id: planId },
          data: {
            purchasesClosedAt: new Date(),
            purchaseClosure: { reason, memberId: member.id, orderId: order.id, remaining },
          },
        });
        return { purchasesClosedAt: updated.purchasesClosedAt, purchaseClosure: updated.purchaseClosure };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
      throw conflict('Plan changed concurrently; refresh and retry', 'plan_conflict');
    }
    throw error;
  }
}
