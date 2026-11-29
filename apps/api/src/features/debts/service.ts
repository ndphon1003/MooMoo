import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { notFound } from '@/lib/http';
import { getProfile } from '@/features/users';
import { visibleGroup } from '@/features/groups';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type DebtRow = {
  payer_id: string;
  payer_user_id: string;
  payer_name: string;
  payer_avatar: string | null;
  receiver_id: string;
  receiver_user_id: string;
  receiver_name: string;
  receiver_avatar: string | null;
  amount: bigint;
};

/** The group's pairwise net debts and the caller's totals, as whole VND strings. */
export async function getGroupDebts(userId: string, groupId: string) {
  await getProfile(userId);
  if (!UUID.test(groupId)) throw notFound('Group not found', 'group_not_found');
  const member = await db.groupMember.findFirst({
    where: { userId, groupId, status: 'ACTIVE', group: visibleGroup },
    select: { id: true },
  });
  if (!member) throw notFound('Group not found', 'group_not_found');

  // The view includes only the latest confirmed bill versions and accounts for settlements,
  // reversals and cross-plan pairwise netting. It produces at most one direction per pair.
  const rows = await db.$queryRaw<DebtRow[]>(Prisma.sql`
    SELECT n.payer_member_id AS payer_id, payer.user_id AS payer_user_id,
      pu.display_name AS payer_name, pu.avatar_key AS payer_avatar,
      n.receiver_member_id AS receiver_id, receiver.user_id AS receiver_user_id,
      ru.display_name AS receiver_name, ru.avatar_key AS receiver_avatar,
      n.net_amount AS amount
    FROM v_net_debts n
    JOIN group_members payer ON payer.id = n.payer_member_id AND payer.group_id = n.group_id
    JOIN users pu ON pu.id = payer.user_id
    JOIN group_members receiver ON receiver.id = n.receiver_member_id AND receiver.group_id = n.group_id
    JOIN users ru ON ru.id = receiver.user_id
    WHERE n.group_id = ${groupId}::uuid
    ORDER BY n.net_amount DESC, n.payer_member_id, n.receiver_member_id`);

  let receivable = 0n;
  let payable = 0n;
  const debts = rows.map((row) => {
    if (row.payer_id === member.id) payable += row.amount;
    if (row.receiver_id === member.id) receivable += row.amount;
    return {
      payer: {
        memberId: row.payer_id,
        userId: row.payer_user_id,
        displayName: row.payer_name,
        avatarKey: row.payer_avatar,
      },
      receiver: {
        memberId: row.receiver_id,
        userId: row.receiver_user_id,
        displayName: row.receiver_name,
        avatarKey: row.receiver_avatar,
      },
      amount: row.amount.toString(),
    };
  });
  return {
    groupId,
    myMemberId: member.id,
    receivable: receivable.toString(),
    payable: payable.toString(),
    debts,
  };
}
