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
    where: { status: { not: 'SUPERSEDED' } },
    orderBy: [{ version: 'desc' }, { createdAt: 'desc' }],
    select: { status: true },
    take: 1,
  },
} satisfies Prisma.PlanSelect;

type PlanRow = Prisma.PlanGetPayload<{ select: typeof planSelect }>;
type Tx = Prisma.TransactionClient;

export function planStage(input: {
  hasMenu: boolean;
  orderStatus?: string;
  billStatus?: string;
}) {
  if (input.billStatus === 'CONFIRMED') return 'BILL_CONFIRMED';
  if (input.billStatus === 'DRAFT') return 'BILL_ADDED';
  if (input.orderStatus === 'CONFIRMED') return 'ORDER_CONFIRMED';
  if (input.hasMenu || input.orderStatus === 'DRAFT') return 'ORDERING';
  return 'NO_MENU';
}

async function publicPlan(row: PlanRow, tx: Tx) {
  const planId = row.id;
  const [menu, image, order, bill, payment] = await Promise.all([
    tx.menu.aggregate({ where: { planId }, _max: { updatedAt: true } }),
    tx.planMenuImage.aggregate({ where: { planId }, _max: { createdAt: true } }),
    tx.order.aggregate({ where: { planId }, _max: { updatedAt: true } }),
    tx.bill.aggregate({ where: { planId }, _max: { updatedAt: true } }),
    tx.paymentRequest.aggregate({ where: { planId }, _max: { updatedAt: true } }),
  ]);
  const dates = [
    row.updatedAt,
    menu._max.updatedAt,
    image._max.createdAt,
    order._max.updatedAt,
    bill._max.updatedAt,
    payment._max.updatedAt,
  ];
  const lastActivityAt = new Date(Math.max(...dates.map((date) => date?.getTime() ?? 0)));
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
      billStatus: row.bills[0]?.status,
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
        return publicPlan(row, tx);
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
      const plans = await Promise.all(rows.map((row) => publicPlan(row, tx)));
      return plans.sort((a, b) => b.lastActivityAt.getTime() - a.lastActivityAt.getTime());
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

export async function getPlan(userId: string, planId: string) {
  if (!uuid.test(planId)) throw notFound('Plan not found');
  return db.$transaction(
    async (tx) => {
      const row = await tx.plan.findUnique({ where: { id: planId }, select: planSelect });
      if (!row) throw notFound('Plan not found');
      await requireGroupMember(userId, row.groupId, tx);
      return publicPlan(row, tx);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
