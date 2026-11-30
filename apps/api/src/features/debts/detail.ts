import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { badRequest, notFound } from '@/lib/http';
import { getProfile } from '@/features/users';
import { visibleGroup } from '@/features/groups';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireMember(userId: string, groupId: string) {
  await getProfile(userId);
  if (!UUID.test(groupId)) throw notFound('Group not found', 'group_not_found');
  const member = await db.groupMember.findFirst({
    where: { userId, groupId, status: 'ACTIVE', group: visibleGroup },
    select: { id: true },
  });
  if (!member) throw notFound('Group not found', 'group_not_found');
  return member.id;
}

type Person = { memberId: string; userId: string; displayName: string; avatarKey: string | null };
type SourceRow = {
  bill_id: string;
  plan_id: string;
  plan_title: string;
  merchant_name: string | null;
  confirmed_at: Date | null;
  amount: bigint;
  payer_id: string;
  payer_user: string;
  payer_name: string;
  payer_avatar: string | null;
  receiver_id: string;
  receiver_user: string;
  receiver_name: string;
  receiver_avatar: string | null;
};

/** Net each pair within the selected scope; retain both directions of the source bills. */
/**
 * Netted pairs in the chosen scope. [memberId] (DB-03) keeps only the pairs where that member pays or
 * receives; netting happens before the filter, so amounts match the unfiltered view.
 */
export async function getDebtDetails(userId: string, groupId: string, planId?: string, memberId?: string) {
  const myMemberId = await requireMember(userId, groupId);
  if (planId && !UUID.test(planId)) throw badRequest('Invalid plan', 'invalid_plan');
  if (memberId && !UUID.test(memberId)) throw badRequest('Invalid member', 'invalid_member');
  const rows = await db.$queryRaw<SourceRow[]>(Prisma.sql`
    SELECT d.bill_id, d.plan_id, p.title AS plan_title, b.merchant_name, b.confirmed_at,
      d.outstanding_amount AS amount,
      payer.id AS payer_id, payer.user_id AS payer_user, pu.display_name AS payer_name, pu.avatar_key AS payer_avatar,
      receiver.id AS receiver_id, receiver.user_id AS receiver_user, ru.display_name AS receiver_name, ru.avatar_key AS receiver_avatar
    FROM v_outstanding_debts d
    JOIN plans p ON p.id = d.plan_id AND p.group_id = d.group_id
    JOIN bills b ON b.id = d.bill_id
    JOIN group_members payer ON payer.id = d.payer_member_id AND payer.group_id = d.group_id
    JOIN users pu ON pu.id = payer.user_id
    JOIN group_members receiver ON receiver.id = d.receiver_member_id AND receiver.group_id = d.group_id
    JOIN users ru ON ru.id = receiver.user_id
    WHERE d.group_id = ${groupId}::uuid AND d.outstanding_amount <> 0
      AND (${planId ?? null}::uuid IS NULL OR d.plan_id = ${planId ?? null}::uuid)
    ORDER BY b.confirmed_at DESC NULLS LAST, d.bill_id, payer.id`);
  const pairs = new Map<
    string,
    { a: Person; b: Person; amount: bigint; sources: { row: SourceRow; signed: bigint }[] }
  >();
  for (const row of rows) {
    const payer = {
      memberId: row.payer_id,
      userId: row.payer_user,
      displayName: row.payer_name,
      avatarKey: row.payer_avatar,
    };
    const receiver = {
      memberId: row.receiver_id,
      userId: row.receiver_user,
      displayName: row.receiver_name,
      avatarKey: row.receiver_avatar,
    };
    const forward = payer.memberId < receiver.memberId;
    const key = forward ? `${payer.memberId}:${receiver.memberId}` : `${receiver.memberId}:${payer.memberId}`;
    const pair = pairs.get(key) ?? {
      a: forward ? payer : receiver,
      b: forward ? receiver : payer,
      amount: 0n,
      sources: [],
    };
    const signed = forward ? row.amount : -row.amount;
    pair.amount += signed;
    pair.sources.push({ row, signed });
    pairs.set(key, pair);
  }
  const debts = [...pairs.values()]
    .filter((pair) => pair.amount !== 0n)
    .filter((pair) => !memberId || pair.a.memberId === memberId || pair.b.memberId === memberId)
    .map((pair) => {
      const forward = pair.amount > 0n;
      return {
        payer: forward ? pair.a : pair.b,
        receiver: forward ? pair.b : pair.a,
        amount: (forward ? pair.amount : -pair.amount).toString(),
        bills: pair.sources.map(({ row, signed }) => ({
          billId: row.bill_id,
          planId: row.plan_id,
          planTitle: row.plan_title,
          merchantName: row.merchant_name,
          confirmedAt: row.confirmed_at,
          amount: (signed < 0n ? -signed : signed).toString(),
          offset: forward ? signed < 0n : signed > 0n,
          // DB-04: the bill's payer gives back what a member overpaid after the bill was revised.
          refund: row.amount < 0n,
        })),
      };
    })
    .sort(
      (a, b) =>
        a.payer.memberId.localeCompare(b.payer.memberId) ||
        a.receiver.memberId.localeCompare(b.receiver.memberId),
    );
  return { myMemberId, debts };
}

/** Read a confirmed bill from the same group; no storage keys or private credentials are returned. */
export async function getSourceBill(userId: string, groupId: string, billId: string) {
  await requireMember(userId, groupId);
  if (!UUID.test(billId)) throw notFound('Bill not found', 'bill_not_found');
  const bill = await db.bill.findFirst({
    where: { id: billId, status: 'CONFIRMED', plan: { groupId } },
    select: {
      id: true,
      billNumber: true,
      merchantName: true,
      confirmedAt: true,
      totalAmount: true,
      subtotal: true,
      totalDiscount: true,
      totalFee: true,
      plan: { select: { id: true, title: true } },
      paidBy: { select: { user: { select: { displayName: true } } } },
      splits: {
        select: {
          memberId: true,
          finalAmount: true,
          member: { select: { user: { select: { displayName: true } } } },
        },
      },
      items: {
        select: { id: true, itemName: true, quantity: true, unitPrice: true, totalAmount: true },
        orderBy: { createdAt: 'asc' },
      },
    },
  });
  if (!bill) throw notFound('Bill not found', 'bill_not_found');
  return {
    ...bill,
    paidBy: bill.paidBy.user.displayName,
    subtotal: bill.subtotal.toString(),
    totalDiscount: bill.totalDiscount.toString(),
    totalFee: bill.totalFee.toString(),
    totalAmount: bill.totalAmount.toString(),
    splits: bill.splits.map((split) => ({
      memberId: split.memberId,
      displayName: split.member.user.displayName,
      amount: split.finalAmount.toString(),
    })),
    items: bill.items.map((item) => ({
      ...item,
      unitPrice: item.unitPrice.toString(),
      totalAmount: item.totalAmount.toString(),
    })),
  };
}
