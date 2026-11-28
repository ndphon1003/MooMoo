import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { activePlans, visibleGroup } from '@/features/groups';

/** Who the member owes or is owed by, as the to-do row names them. */
export type TaskPerson = {
  memberId: string;
  userId: string;
  displayName: string;
  avatarKey: string | null;
};

/**
 * One row of "Việc cần làm" on 01 Trang chủ (DS-02 #185):
 * - COLLECT: [counterpart] owes the member [amount] in the group ("Nhắc Vũ trả 30.000đ").
 * - PAY: the member owes [counterpart] [amount] ("Trả Lan 45.000đ").
 * - PLAN: a plan still on its way to a confirmed bill ("Mì cay Sasin · Chưa có menu").
 * Money is netted pairwise inside the group and counts confirmed bills only (v_net_debts).
 */
export type HomeTask =
  | {
      type: 'COLLECT' | 'PAY';
      groupId: string;
      groupName: string;
      amount: string;
      counterpart: TaskPerson;
      /** Confirmed bills with something still open between the two: "1 hóa đơn". */
      billCount: number;
      /** Titles of the plans those bills belong to: "Cafe làm đồ án". */
      planTitles: string[];
    }
  | {
      type: 'PLAN';
      groupId: string;
      groupName: string;
      planId: string;
      title: string;
      /** NO_MENU, ORDERING, ORDER_CONFIRMED or BILL_ADDED (see the plans API). */
      stage: string;
    };

type DebtRow = {
  group_id: string;
  payer_member_id: string;
  receiver_member_id: string;
  net_amount: bigint;
  counterpart_member_id: string;
  counterpart_user_id: string;
  display_name: string;
  avatar_key: string | null;
  bill_count: number;
  plan_titles: string[] | null;
};

/**
 * Everything the member should act on, group by group (most recently joined first): what to
 * collect, the unfinished plans (latest first), then what to pay. Groups the member left and
 * archived demo groups are skipped.
 */
export async function listHomeTasks(userId: string): Promise<HomeTask[]> {
  const memberships = await db.groupMember.findMany({
    where: { userId, status: 'ACTIVE', group: visibleGroup },
    select: { id: true, group: { select: { id: true, name: true } } },
    orderBy: { joinedAt: 'desc' },
  });
  if (!memberships.length) return [];
  const memberIds = memberships.map((m) => m.id);
  const groupIds = memberships.map((m) => m.group.id);

  const [debts, plans] = await Promise.all([
    db.$queryRaw<DebtRow[]>(Prisma.sql`
      SELECT n.group_id, n.payer_member_id, n.receiver_member_id, n.net_amount,
        cp.id AS counterpart_member_id, cp.user_id AS counterpart_user_id, u.display_name, u.avatar_key,
        (SELECT COUNT(DISTINCT d.bill_id) FROM v_outstanding_debts d
          WHERE d.group_id = n.group_id AND d.payer_member_id = n.payer_member_id
            AND d.receiver_member_id = n.receiver_member_id AND d.outstanding_amount > 0)::int AS bill_count,
        (SELECT ARRAY_AGG(DISTINCT p.title) FROM v_outstanding_debts d JOIN plans p ON p.id = d.plan_id
          WHERE d.group_id = n.group_id AND d.payer_member_id = n.payer_member_id
            AND d.receiver_member_id = n.receiver_member_id AND d.outstanding_amount > 0) AS plan_titles
      FROM v_net_debts n
      JOIN group_members cp ON cp.id = CASE
        WHEN n.payer_member_id = ANY(${memberIds}::uuid[]) THEN n.receiver_member_id
        ELSE n.payer_member_id END
      JOIN users u ON u.id = cp.user_id
      WHERE n.payer_member_id = ANY(${memberIds}::uuid[]) OR n.receiver_member_id = ANY(${memberIds}::uuid[])
      ORDER BY n.net_amount DESC`),
    activePlans(groupIds),
  ]);

  return memberships.flatMap(({ id: myMemberId, group }) => {
    const inGroup = debts.filter((row) => row.group_id === group.id);
    const debt = (row: DebtRow, type: 'COLLECT' | 'PAY'): HomeTask => ({
      type,
      groupId: group.id,
      groupName: group.name,
      amount: BigInt(row.net_amount).toString(),
      counterpart: {
        memberId: row.counterpart_member_id,
        userId: row.counterpart_user_id,
        displayName: row.display_name,
        avatarKey: row.avatar_key,
      },
      billCount: row.bill_count,
      planTitles: [...(row.plan_titles ?? [])].sort(),
    });
    return [
      ...inGroup.filter((row) => row.receiver_member_id === myMemberId).map((row) => debt(row, 'COLLECT')),
      ...plans
        .filter((plan) => plan.groupId === group.id && plan.stage !== 'BILL_CONFIRMED')
        .map(
          (plan): HomeTask => ({
            type: 'PLAN',
            groupId: group.id,
            groupName: group.name,
            planId: plan.id,
            title: plan.title,
            stage: plan.stage,
          }),
        ),
      ...inGroup.filter((row) => row.payer_member_id === myMemberId).map((row) => debt(row, 'PAY')),
    ];
  });
}
