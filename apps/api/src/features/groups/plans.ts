import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { badRequest, conflict, notFound } from '@/lib/http';
import { requireGroupMember } from '@/features/users';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createPlanInput(body: Record<string, unknown>) {
  if (Object.keys(body).some((key) => key !== 'title')) throw badRequest('Unknown field');
  const title = typeof body.title === 'string' ? body.title.normalize('NFC').trim() : '';
  if (!title || title.length > 100) throw badRequest('Invalid title');
  return { title };
}

const planSelect = {
  id: true,
  groupId: true,
  createdByMemberId: true,
  buyerMemberId: true,
  title: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  menus: {
    where: { processingStatus: 'READY', items: { some: { isAvailable: true } } },
    select: { id: true },
    take: 1,
  },
  orders: {
    where: { status: { not: 'SUPERSEDED' } },
    orderBy: { version: 'desc' },
    select: { status: true },
    take: 1,
  },
  bills: {
    where: { status: { in: ['DRAFT', 'CONFIRMED'] } },
    select: { status: true },
  },
} satisfies Prisma.PlanSelect;

type PlanRow = Prisma.PlanGetPayload<{ select: typeof planSelect }>;
type Tx = Prisma.TransactionClient;

export function planStage(input: { hasMenu: boolean; orderStatus?: string; billStatuses?: string[] }) {
  const bills = input.billStatuses ?? [];
  if (bills.includes('DRAFT')) return 'BILL_ADDED';
  if (bills.length && bills.every((status) => status === 'CONFIRMED')) return 'BILL_CONFIRMED';
  if (input.orderStatus === 'CONFIRMED') return 'ORDER_CONFIRMED';
  if (input.hasMenu || input.orderStatus === 'DRAFT') return 'ORDERING';
  return 'NO_MENU';
}

// One aggregate per child table, regardless of how many plans are listed.
async function activityByPlan(tx: Tx, planIds: string[]) {
  const activity = new Map<string, number>();
  if (!planIds.length) return activity;
  const where = { planId: { in: planIds } };
  const [menus, images, orders, bills, payments] = await Promise.all([
    tx.menu.groupBy({ by: ['planId'], where, _max: { updatedAt: true } }),
    tx.planMenuImage.groupBy({ by: ['planId'], where, _max: { createdAt: true } }),
    tx.order.groupBy({ by: ['planId'], where, _max: { updatedAt: true } }),
    tx.bill.groupBy({ by: ['planId'], where, _max: { updatedAt: true } }),
    tx.paymentRequest.groupBy({ by: ['planId'], where, _max: { updatedAt: true } }),
  ]);
  const record = (id: string | null, date: Date | null) => {
    if (id && date) activity.set(id, Math.max(activity.get(id) ?? 0, date.getTime()));
  };
  for (const group of [menus, orders, bills, payments]) {
    for (const row of group) record(row.planId, row._max.updatedAt);
  }
  for (const row of images) record(row.planId, row._max.createdAt);
  return activity;
}

function publicPlan(row: PlanRow, latestChildActivity = 0) {
  const lastActivityAt = new Date(Math.max(row.updatedAt.getTime(), latestChildActivity));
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
    }),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastActivityAt,
  };
}

export async function createPlan(userId: string, groupId: string, body: Record<string, unknown>) {
  const input = createPlanInput(body);
  try {
    return await db.$transaction(
      async (tx) => {
        const member = await requireGroupMember(userId, groupId, tx);
        const row = await tx.plan.create({
          data: {
            groupId,
            title: input.title,
            createdByMemberId: member.id,
            buyerMemberId: member.id,
          },
          select: planSelect,
        });
        return publicPlan(row);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
      throw conflict('Group changed concurrently; retry');
    }
    throw error;
  }
}

export async function listPlans(userId: string, groupId: string) {
  return db.$transaction(
    async (tx) => {
      await requireGroupMember(userId, groupId, tx);
      const rows = await tx.plan.findMany({
        where: { groupId },
        select: planSelect,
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
    select: planSelect,
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
  });
  return rows.map((row) => ({
    id: row.id,
    groupId: row.groupId,
    title: row.title,
    stage: publicPlan(row).stage,
    updatedAt: row.updatedAt,
  }));
}

export async function getPlan(userId: string, planId: string) {
  if (!uuid.test(planId)) throw notFound('Plan not found');
  return db.$transaction(
    async (tx) => {
      const row = await tx.plan.findUnique({ where: { id: planId }, select: planSelect });
      if (!row) throw notFound('Plan not found');
      await requireGroupMember(userId, row.groupId, tx);
      const activity = await activityByPlan(tx, [row.id]);
      return publicPlan(row, activity.get(row.id));
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
