import { Prisma } from '@prisma/client';
import { requireGroupMember } from '@/features/users';
import { db } from '@/lib/db';
import { badRequest, conflict, notFound } from '@/lib/http';
import { chatId, messageInput, parseGroupInput } from './schema';
import { loadLiveChat } from './chat-live';

const PAGE_SIZE = 40;
const senderSelect = { user: { select: { id: true, displayName: true, avatarKey: true } } } as const;
const messageSelect = {
  id: true,
  type: true,
  content: true,
  createdAt: true,
  senderMemberId: true,
  sender: { select: senderSelect },
} as const;
const groupMessageSelect = {
  ...messageSelect,
  plan: { select: { id: true, groupId: true, title: true } },
} as const;
type Message = Prisma.PlanMessageGetPayload<{ select: typeof messageSelect }>;
type GroupMessage = Prisma.GroupMessageGetPayload<{ select: typeof groupMessageSelect }>;

function publicMessage({ id, type, content, createdAt, senderMemberId, sender }: Message) {
  return {
    id,
    type,
    content,
    createdAt,
    senderMemberId,
    senderName: sender?.user.displayName ?? null,
    senderUserId: sender?.user.id ?? null,
    senderAvatarKey: sender?.user.avatarKey ?? null,
  };
}

function publicGroupMessage({ plan, ...message }: GroupMessage, groupId: string) {
  return {
    ...publicMessage(message),
    plan: plan?.groupId === groupId ? { id: plan.id, title: plan.title } : null,
  };
}

function pageOptions(query: URLSearchParams) {
  const before = query.get('before');
  const after = query.get('after');
  const cursor = after ?? before;
  if ((before !== null && after !== null) || (cursor !== null && !chatId.safeParse(cursor).success)) {
    throw badRequest('Invalid chat cursor', 'invalid_chat_cursor');
  }
  const direction = after ? 'asc' : 'desc';
  return {
    after,
    cursor,
    args: {
      orderBy: [{ createdAt: direction }, { id: direction }],
      take: PAGE_SIZE + 1,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    } satisfies {
      orderBy: Prisma.PlanMessageOrderByWithRelationInput[];
      take: number;
      cursor?: { id: string };
      skip?: number;
    },
  };
}

function messagePage<T extends { id: string }>(rows: T[], after: string | null, myMemberId: string) {
  const hasMore = rows.length > PAGE_SIZE;
  const messages = rows.slice(0, PAGE_SIZE);
  if (!after) messages.reverse();
  return {
    messages,
    myMemberId,
    olderCursor: !after && hasMore ? messages[0].id : null,
    hasMoreAfter: Boolean(after && hasMore),
  };
}

// Serialize appends per conversation so a forward cursor cannot pass an uncommitted message.
export async function lockGroupChat(tx: Prisma.TransactionClient, groupId: string) {
  await tx.$queryRaw`SELECT id FROM groups WHERE id = ${groupId}::uuid FOR NO KEY UPDATE`;
}

function nextMessageAt(last: { createdAt: Date } | null) {
  return new Date(Math.max(Date.now(), (last?.createdAt.getTime() ?? 0) + 1));
}

export async function appendGroupMessage(
  tx: Prisma.TransactionClient,
  data: Prisma.GroupMessageUncheckedCreateInput,
) {
  const last = await tx.groupMessage.findFirst({
    where: { groupId: data.groupId },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return tx.groupMessage.create({
    data: { ...data, createdAt: nextMessageAt(last) },
    select: groupMessageSelect,
  });
}

export async function listGroupMessages(
  userId: string,
  groupId: string,
  query: URLSearchParams,
  signal: AbortSignal,
) {
  return loadLiveChat('group:' + groupId.toLowerCase(), query, signal, () =>
    groupMessagePage(userId, groupId, query),
  );
}

async function groupMessagePage(userId: string, groupId: string, query: URLSearchParams) {
  const { cursor, after, args } = pageOptions(query);
  return db.$transaction(async (tx) => {
    const member = await requireGroupMember(userId, groupId, tx);
    if (
      cursor &&
      !(await tx.groupMessage.findFirst({ where: { id: cursor, groupId }, select: { id: true } }))
    ) {
      throw badRequest('Chat cursor is outside this conversation', 'invalid_chat_cursor');
    }
    const rows = await tx.groupMessage.findMany({ ...args, where: { groupId }, select: groupMessageSelect });
    const page = messagePage(
      rows.map((row) => publicGroupMessage(row, member.groupId)),
      after,
      member.id,
    );
    const last = page.messages.at(-1);
    if (last && !query.has('before')) {
      // Compare the original database timestamp so older rows with sub-millisecond times also count as read.
      await tx.$executeRaw`
        UPDATE group_members AS member SET last_read_at = message.created_at
        FROM group_messages AS message
        WHERE member.id = ${member.id}::uuid AND member.status = 'ACTIVE' AND message.id = ${last.id}::uuid
          AND (member.last_read_at IS NULL OR member.last_read_at < message.created_at)
      `;
    }
    return page;
  });
}

function requireSameMessage(
  existing: { senderMemberId: string | null; type: string; content: string },
  memberId: string,
  content: string,
) {
  if (existing.senderMemberId !== memberId || existing.type !== 'USER' || existing.content !== content) {
    throw conflict('Message ID already used');
  }
}

export async function sendGroupMessage(userId: string, groupId: string, body: Record<string, unknown>) {
  const { content, clientMessageId } = parseGroupInput(messageInput, body, 'Invalid message');
  return db.$transaction(async (tx) => {
    await requireGroupMember(userId, groupId, tx);
    await lockGroupChat(tx, groupId);
    const member = await requireGroupMember(userId, groupId, tx);
    const existing = clientMessageId
      ? await tx.groupMessage.findUnique({
          where: { id: clientMessageId },
          select: { ...groupMessageSelect, groupId: true },
        })
      : null;
    if (existing) {
      if (existing.groupId !== member.groupId) throw conflict('Message ID already used');
      requireSameMessage(existing, member.id, content);
      return publicGroupMessage(existing, member.groupId);
    }
    const row = await appendGroupMessage(tx, {
      id: clientMessageId,
      groupId,
      senderMemberId: member.id,
      content,
    });
    return publicGroupMessage(row, member.groupId);
  });
}

async function requirePlan(tx: Prisma.TransactionClient, planId: string) {
  if (!chatId.safeParse(planId).success) throw notFound('Plan not found');
  const plan = await tx.plan.findUnique({
    where: { id: planId },
    select: { id: true, groupId: true, status: true },
  });
  if (!plan) throw notFound('Plan not found');
  return plan;
}

export async function listPlanMessages(
  userId: string,
  planId: string,
  query: URLSearchParams,
  signal: AbortSignal,
) {
  return loadLiveChat('plan:' + planId.toLowerCase(), query, signal, () =>
    planMessagePage(userId, planId, query),
  );
}

async function planMessagePage(userId: string, planId: string, query: URLSearchParams) {
  const { cursor, after, args } = pageOptions(query);
  return db.$transaction(async (tx) => {
    const { groupId } = await requirePlan(tx, planId);
    const member = await requireGroupMember(userId, groupId, tx);
    if (
      cursor &&
      !(await tx.planMessage.findFirst({ where: { id: cursor, planId }, select: { id: true } }))
    ) {
      throw badRequest('Chat cursor is outside this conversation', 'invalid_chat_cursor');
    }
    const rows = await tx.planMessage.findMany({ ...args, where: { planId }, select: messageSelect });
    return messagePage(rows.map(publicMessage), after, member.id);
  });
}

export async function sendPlanMessage(userId: string, planId: string, body: Record<string, unknown>) {
  const { content, clientMessageId } = parseGroupInput(messageInput, body, 'Invalid message');
  return db.$transaction(async (tx) => {
    const { groupId } = await requirePlan(tx, planId);
    await requireGroupMember(userId, groupId, tx);
    await tx.$queryRaw`SELECT id FROM plans WHERE id = ${planId}::uuid FOR NO KEY UPDATE`;
    const plan = await requirePlan(tx, planId);
    const member = await requireGroupMember(userId, groupId, tx);
    const existing = clientMessageId
      ? await tx.planMessage.findUnique({
          where: { id: clientMessageId },
          select: { ...messageSelect, planId: true },
        })
      : null;
    if (existing) {
      if (existing.planId !== plan.id) throw conflict('Message ID already used');
      requireSameMessage(existing, member.id, content);
      return publicMessage(existing);
    }
    if (plan.status !== 'ACTIVE') throw conflict('Plan is closed', 'plan_closed');
    const last = await tx.planMessage.findFirst({
      where: { planId },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    return publicMessage(
      await tx.planMessage.create({
        data: {
          id: clientMessageId,
          planId,
          senderMemberId: member.id,
          content,
          createdAt: nextMessageAt(last),
        },
        select: messageSelect,
      }),
    );
  });
}
