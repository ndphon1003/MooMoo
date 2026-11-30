import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { notFound } from '@/lib/http';
import { getProfile } from '@/features/users';
import { coverageSelect, purchaseCoverage } from '@/lib/purchase-coverage';
import { memberSelect, publicMember } from './service';
import { activityByPlan, planStage, stageOrderWhere } from './plans';
import { balanceFields, groupStats, visibleGroup } from './stats';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How many rows "Hoạt động gần đây" shows. */
export const ACTIVITY_LIMIT = 15;

/**
 * The five-step bar on 02 Trang nhóm. [stage] is the same value as the plans API (plans.ts:
 * NO_MENU, ORDERING, ORDER_CONFIRMED, BILL_ADDED, BILL_CONFIRMED); the last step fills once a
 * confirmed bill has nothing left to pay, or the plan is COMPLETED.
 */
const STEP: Record<string, number> = {
  NO_MENU: 0,
  ORDERING: 1,
  ORDER_CONFIRMED: 2,
  BILL_ADDED: 3,
  BILL_CONFIRMED: 4,
};

/** "Chờ thu tiền" vs "Đã xong": a confirmed bill is paid off when nothing is outstanding. */
export function planProgress(plan: { status: string; stage: string; outstanding: bigint }) {
  const paidOff = plan.status === 'COMPLETED' || (plan.stage === 'BILL_CONFIRMED' && plan.outstanding === 0n);
  return { paidOff, progress: paidOff ? 5 : (STEP[plan.stage] ?? 0) };
}

const personSelect = memberSelect;
type Person = Prisma.GroupMemberGetPayload<{ select: typeof personSelect }>;
const person = (member: Person) => ({
  memberId: member.id,
  userId: member.userId,
  displayName: member.user.displayName,
  avatarKey: member.user.avatarKey,
});

/**
 * GR-02: everything 02 Trang nhóm draws for one group: members, the caller's balance, unread chat
 * and latest message, the group's plans with their stage, and recent activity. 404 when the group
 * does not exist, is an archived demo group, or the caller is not an active member.
 */
export async function getGroup(userId: string, groupId: string) {
  await getProfile(userId);
  if (!UUID.test(groupId)) throw notFound('Group not found', 'group_not_found');
  const me = await db.groupMember.findFirst({
    where: { userId, groupId, status: 'ACTIVE', group: visibleGroup },
    select: {
      id: true,
      role: true,
      group: {
        select: {
          id: true,
          name: true,
          description: true,
          avatarKey: true,
          aiConsent: true,
          createdAt: true,
          createdById: true,
          members: { where: { status: 'ACTIVE' }, select: memberSelect, orderBy: { joinedAt: 'asc' } },
        },
      },
    },
  });
  if (!me) throw notFound('Group not found', 'group_not_found');
  const { group } = me;

  const [stats, plans, activity, memberDebts] = await Promise.all([
    groupStats([{ memberId: me.id, groupId }]),
    groupPlans(groupId),
    recentActivity(groupId, group),
    memberDebtsFor(groupId, me.id),
  ]);
  const members = group.members.map(publicMember);
  return {
    id: group.id,
    name: group.name,
    description: group.description,
    avatarKey: group.avatarKey,
    aiConsent: group.aiConsent,
    createdAt: group.createdAt,
    role: me.role,
    myMemberId: me.id,
    memberCount: members.length,
    members,
    memberDebts,
    ...balanceFields(stats.get(groupId)!),
    plans,
    activity,
  };
}

/** Pairwise debts visible to this caller. A positive amount means the other member owes them. */
async function memberDebtsFor(groupId: string, memberId: string) {
  const rows = await db.$queryRaw<{ other_id: string; amount: bigint }[]>(Prisma.sql`
    SELECT CASE WHEN receiver_member_id = ${memberId}::uuid THEN payer_member_id ELSE receiver_member_id END AS other_id,
      CASE WHEN receiver_member_id = ${memberId}::uuid THEN net_amount ELSE -net_amount END AS amount
    FROM v_net_debts
    WHERE group_id = ${groupId}::uuid
      AND (payer_member_id = ${memberId}::uuid OR receiver_member_id = ${memberId}::uuid)`);
  return Object.fromEntries(rows.map((row) => [row.other_id, row.amount.toString()]));
}

/** Active and completed plans, most recent activity first. Cancelled plans are hidden. */
async function groupPlans(groupId: string) {
  const plans = await db.plan.findMany({
    where: { groupId, status: { not: 'CANCELLED' } },
    select: {
      id: true,
      title: true,
      status: true,
      purchasesClosedAt: true,
      createdAt: true,
      updatedAt: true,
      _count: { select: { messages: true } },
      messages: { select: { createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1 },
      // Same rules as the plans API (plans.ts), so both report the same stage.
      menus: {
        where: { processingStatus: 'READY', items: { some: { isAvailable: true } } },
        select: { id: true },
        take: 1,
      },
      orders: {
        where: stageOrderWhere(),
        orderBy: { version: 'desc' },
        select: { status: true, items: { select: coverageSelect } },
      },
      bills: { where: { status: { in: ['DRAFT', 'CONFIRMED'] } }, select: { status: true } },
    },
  });
  if (!plans.length) return [];
  const planIds = plans.map((plan) => plan.id);
  const [outstanding, activity] = await Promise.all([
    db.$queryRaw<{ plan_id: string; amount: bigint }[]>(Prisma.sql`
    SELECT plan_id, SUM(outstanding_amount)::bigint AS amount
    FROM v_outstanding_debts
    WHERE plan_id = ANY(${planIds}::uuid[])
    GROUP BY plan_id`),
    activityByPlan(db, planIds),
  ]);

  return plans
    .map((plan) => {
      const confirmed = plan.orders.find((order) => order.status === 'CONFIRMED');
      const coverage = confirmed ? purchaseCoverage(confirmed.items) : null;
      if (plan.purchasesClosedAt && coverage) {
        coverage.unpurchased += coverage.remaining;
        coverage.remaining = 0;
      }
      const stage = planStage({
        hasMenu: plan.menus.length > 0,
        orderStatus: plan.orders[0]?.status,
        billStatuses: plan.bills.map((b) => b.status),
        remainingQuantity: coverage?.remaining,
      });
      const { paidOff, progress } = planProgress({
        status: plan.status,
        stage,
        outstanding: BigInt(outstanding.find((row) => row.plan_id === plan.id)?.amount ?? 0),
      });
      const lastMessageAt = plan.messages[0]?.createdAt ?? null;
      return {
        id: plan.id,
        title: plan.title,
        status: plan.status,
        stage,
        coverage,
        purchasesClosedAt: plan.purchasesClosedAt,
        paidOff,
        progress,
        messageCount: plan._count.messages,
        createdAt: plan.createdAt,
        lastMessageAt,
        lastActivityAt: new Date(Math.max(plan.updatedAt.getTime(), activity.get(plan.id) ?? 0)),
      };
    })
    .sort((a, b) => b.lastActivityAt.getTime() - a.lastActivityAt.getTime());
}

type ActivityPerson = ReturnType<typeof person>;
export type Activity = {
  id: string;
  /** GROUP_CREATED | MEMBER_JOINED | PLAN_CREATED | BILL_CONFIRMED | PAYMENT | REMINDER */
  type: string;
  at: Date;
  actor: ActivityPerson | null;
  /** Who got the money (PAYMENT) or the reminder (REMINDER). */
  counterpart: ActivityPerson | null;
  /** đồng, as a string: the payment, or the confirmed bill's total. */
  amount: string | null;
  planTitle: string | null;
};

/**
 * "Hoạt động gần đây": derived from the tables, newest first. No activity table: each source
 * contributes its latest rows and the merge keeps the newest [ACTIVITY_LIMIT].
 */
async function recentActivity(
  groupId: string,
  group: { id: string; createdAt: Date; createdById: string; members: Person[] },
): Promise<Activity[]> {
  const take = ACTIVITY_LIMIT;
  const [creator, joins, plans, bills, payments, reminders] = await Promise.all([
    group.members.find((m) => m.userId === group.createdById) ??
      db.groupMember.findFirst({ where: { groupId, userId: group.createdById }, select: personSelect }),
    // GR-03: members who joined after the group was created (by invite link). Members added at
    // creation share the group's timestamp, since both rows come from one transaction.
    db.groupMember.findMany({
      where: { groupId, status: 'ACTIVE', joinedAt: { gt: group.createdAt } },
      select: { ...personSelect, joinedAt: true },
      orderBy: { joinedAt: 'desc' },
      take,
    }),
    db.plan.findMany({
      where: { groupId, status: { not: 'CANCELLED' } },
      select: { id: true, title: true, createdAt: true, createdBy: { select: personSelect } },
      orderBy: { createdAt: 'desc' },
      take,
    }),
    db.bill.findMany({
      where: { plan: { groupId }, status: 'CONFIRMED', confirmedAt: { not: null } },
      select: {
        id: true,
        totalAmount: true,
        confirmedAt: true,
        confirmedBy: { select: personSelect },
        plan: { select: { title: true } },
      },
      orderBy: { confirmedAt: 'desc' },
      take,
    }),
    db.paymentTransaction.findMany({
      // An undone "Đã nhận" keeps its row, but every settlement is reversed: it is not a payment anymore.
      where: {
        groupId,
        status: 'SUCCESS',
        settlements: { some: { type: { not: 'REVERSAL' }, reversedBy: null } },
      },
      select: {
        id: true,
        amount: true,
        paidAt: true,
        createdAt: true,
        payer: { select: personSelect },
        receiver: { select: personSelect },
        paymentRequest: { select: { plan: { select: { title: true } } } },
        // A transfer made without a request still names its plan through the split it paid.
        settlements: {
          where: { type: { not: 'REVERSAL' } },
          select: { billSplit: { select: { bill: { select: { plan: { select: { title: true } } } } } } },
          take: 1,
        },
      },
      orderBy: { createdAt: 'desc' },
      take,
    }),
    db.paymentReminder.findMany({
      where: { groupId },
      select: {
        id: true,
        createdAt: true,
        sender: { select: personSelect },
        recipient: { select: personSelect },
        paymentRequest: { select: { plan: { select: { title: true } } } },
      },
      orderBy: { createdAt: 'desc' },
      take,
    }),
  ]);

  const items: Activity[] = [
    {
      id: `group:${group.id}`,
      type: 'GROUP_CREATED',
      at: group.createdAt,
      actor: creator ? person(creator) : null,
      counterpart: null,
      amount: null,
      planTitle: null,
    },
    ...joins.map((m) => ({
      id: `joined:${m.id}`,
      type: 'MEMBER_JOINED',
      at: m.joinedAt,
      actor: person(m),
      counterpart: null,
      amount: null,
      planTitle: null,
    })),
    ...plans.map((p) => ({
      id: `plan:${p.id}`,
      type: 'PLAN_CREATED',
      at: p.createdAt,
      actor: person(p.createdBy),
      counterpart: null,
      amount: null,
      planTitle: p.title,
    })),
    ...bills.map((b) => ({
      id: `bill:${b.id}`,
      type: 'BILL_CONFIRMED',
      at: b.confirmedAt!,
      actor: b.confirmedBy ? person(b.confirmedBy) : null,
      counterpart: null,
      amount: b.totalAmount.toString(),
      planTitle: b.plan.title,
    })),
    ...payments.map((t) => ({
      id: `payment:${t.id}`,
      type: 'PAYMENT',
      at: t.paidAt ?? t.createdAt,
      actor: person(t.payer),
      counterpart: person(t.receiver),
      amount: t.amount.toString(),
      planTitle: t.paymentRequest?.plan?.title ?? t.settlements[0]?.billSplit.bill.plan.title ?? null,
    })),
    ...reminders.map((r) => ({
      id: `reminder:${r.id}`,
      type: 'REMINDER',
      at: r.createdAt,
      actor: person(r.sender),
      counterpart: person(r.recipient),
      amount: null,
      planTitle: r.paymentRequest?.plan?.title ?? null,
    })),
  ];
  return items.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, ACTIVITY_LIMIT);
}
