import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';

/** Groups the app shows: everything except archived demo groups. */
export const visibleGroup = {
  OR: [{ demoFixtureRun: null }, { demoFixtureRun: { archivedAt: null } }],
} satisfies Prisma.GroupWhereInput;

/** The newest group chat message, as the home row and the group screen preview it. */
export type LastMessage = {
  type: string;
  content: string;
  /** null for SYSTEM notices, which have no sender. */
  senderName: string | null;
  createdAt: Date;
};

/** What one member sees about one group: their netted balance, unread chat, latest message. */
export type GroupStats = {
  receivable: bigint;
  payable: bigint;
  /** The group has at least one confirmed bill, so a zero balance means "Đã xong". */
  hasConfirmedBills: boolean;
  unreadCount: number;
  lastMessage: LastMessage | null;
};

type Membership = { memberId: string; groupId: string };

/**
 * Balance, unread count and latest message for each of the caller's memberships, keyed by group.
 * Balances come from v_user_balances (debt views, migration 008): only confirmed bills count,
 * netted pairwise inside the group.
 */
export async function groupStats(memberships: Membership[]): Promise<Map<string, GroupStats>> {
  const stats = new Map<string, GroupStats>();
  if (!memberships.length) return stats;
  const memberIds = memberships.map((m) => m.memberId);
  const groupIds = memberships.map((m) => m.groupId);

  const [balances, unread, billed, messages] = await Promise.all([
    db.$queryRaw<{ group_id: string; receivable_amount: bigint; payable_amount: bigint }[]>(Prisma.sql`
      SELECT group_id, receivable_amount, payable_amount
      FROM v_user_balances
      WHERE member_id = ANY(${memberIds}::uuid[])`),
    db.$queryRaw<{ group_id: string; unread: number }[]>(Prisma.sql`
      SELECT me.group_id, COUNT(m.id)::int AS unread
      FROM group_members me
      JOIN group_messages m ON m.group_id = me.group_id
        AND m.created_at > COALESCE(me.last_read_at, '-infinity'::timestamptz)
        AND m.sender_member_id IS DISTINCT FROM me.id
      WHERE me.id = ANY(${memberIds}::uuid[])
      GROUP BY me.group_id`),
    db.$queryRaw<{ group_id: string }[]>(Prisma.sql`
      SELECT DISTINCT p.group_id
      FROM bills b JOIN plans p ON p.id = b.plan_id
      WHERE b.status = 'CONFIRMED' AND p.group_id = ANY(${groupIds}::uuid[])`),
    db.$queryRaw<
      { group_id: string; type: string; content: string; created_at: Date; sender_name: string | null }[]
    >(Prisma.sql`
      SELECT DISTINCT ON (m.group_id) m.group_id, m.type, m.content, m.created_at, u.display_name AS sender_name
      FROM group_messages m
      LEFT JOIN group_members gm ON gm.id = m.sender_member_id
      LEFT JOIN users u ON u.id = gm.user_id
      WHERE m.group_id = ANY(${groupIds}::uuid[])
      ORDER BY m.group_id, m.created_at DESC`),
  ]);

  for (const groupId of groupIds) {
    const balance = balances.find((row) => row.group_id === groupId);
    const message = messages.find((row) => row.group_id === groupId);
    stats.set(groupId, {
      receivable: BigInt(balance?.receivable_amount ?? 0),
      payable: BigInt(balance?.payable_amount ?? 0),
      hasConfirmedBills: billed.some((row) => row.group_id === groupId),
      unreadCount: unread.find((row) => row.group_id === groupId)?.unread ?? 0,
      lastMessage: message
        ? {
            type: message.type,
            content: message.content,
            senderName: message.sender_name,
            createdAt: message.created_at,
          }
        : null,
    });
  }
  return stats;
}

/** Money goes out as a string of whole đồng so the client never loses precision. */
export function balanceFields(stats: GroupStats) {
  return {
    receivable: stats.receivable.toString(),
    payable: stats.payable.toString(),
    settled: stats.hasConfirmedBills && stats.receivable === 0n && stats.payable === 0n,
    unreadCount: stats.unreadCount,
    lastMessage: stats.lastMessage,
  };
}
