import { randomInt, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '@/lib/db';
import { HttpError, badRequest, conflict, notFound } from '@/lib/http';
import { requireGroupMember, resolveRecipientWallet } from '@/features/users';

// PM-01..PM-04: payment requests, simulated MoMo transfers, their results, and the receiver's
// "Đã nhận" confirmation with undo. No real MoMo API is called; wallets are SIMULATED.

type Tx = Prisma.TransactionClient;
const REQUEST_TTL_MS = 7 * 24 * 60 * 60_000;
const MAX_AMOUNT = 1_000_000_000n;

const id = z.guid();
const money = z
  .union([z.number().int(), z.string().regex(/^\d{1,10}$/)])
  .transform((value) => BigInt(value))
  .refine((value) => value > 0n && value <= MAX_AMOUNT, 'Amount must be between 1 and 1,000,000,000 VND');
const note = z.string().normalize().trim().max(300).nullish();
const idempotencyKey = z.string().trim().min(8).max(100);

export const requestInput = z.strictObject({
  payerMemberIds: z.array(id).min(1).max(49),
  planId: id.optional(),
  message: note,
});
export const transferInput = z.strictObject({
  receiverMemberId: id,
  amount: money,
  message: note,
  idempotencyKey,
});
export const receivedInput = z.strictObject({
  payerMemberId: id,
  amount: money.optional(),
  idempotencyKey,
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw badRequest('Invalid payment input', 'invalid_payment');
  return result.data;
}

/** 54000n -> "54.000 ₫", for system messages. */
export function formatVnd(amount: bigint) {
  return amount.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' ₫';
}

/**
 * One split seen as a debt from `payer` to `receiver`. A split whose member paid more than a revised
 * share (negative outstanding) is a `refund`: the bill payer owes that member the difference, and
 * settling it writes REFUND rows on the split.
 */
type Split = { id: string; payer: string; receiver: string; outstanding: bigint; refund: boolean };

/** Current unsettled splits between two members, oldest bill first. */
async function pairSplits(tx: Tx, groupId: string, a: string, b: string): Promise<Split[]> {
  const rows = await tx.$queryRaw<
    {
      bill_split_id: string;
      payer_member_id: string;
      receiver_member_id: string;
      outstanding_amount: bigint;
    }[]
  >(Prisma.sql`
    SELECT o.bill_split_id, o.payer_member_id, o.receiver_member_id, o.outstanding_amount
    FROM v_outstanding_debts o
    JOIN bills b ON b.id = o.bill_id
    WHERE o.group_id = ${groupId}::uuid AND o.outstanding_amount <> 0
      AND ((o.payer_member_id = ${a}::uuid AND o.receiver_member_id = ${b}::uuid)
        OR (o.payer_member_id = ${b}::uuid AND o.receiver_member_id = ${a}::uuid))
    ORDER BY b.confirmed_at NULLS LAST, b.created_at, o.bill_split_id`);
  return rows.map((r) =>
    r.outstanding_amount > 0n
      ? {
          id: r.bill_split_id,
          payer: r.payer_member_id,
          receiver: r.receiver_member_id,
          outstanding: r.outstanding_amount,
          refund: false,
        }
      : {
          id: r.bill_split_id,
          payer: r.receiver_member_id,
          receiver: r.payer_member_id,
          outstanding: -r.outstanding_amount,
          refund: true,
        },
  );
}

/** What `payer` still owes `receiver` after netting both directions (0 if nothing). */
function netOf(splits: Split[], payer: string) {
  const net = splits.reduce((sum, s) => sum + (s.payer === payer ? s.outstanding : -s.outstanding), 0n);
  return net > 0n ? net : 0n;
}

async function netDebt(tx: Tx, groupId: string, payer: string, receiver: string) {
  return netOf(await pairSplits(tx, groupId, payer, receiver), payer);
}

/** Serializes every money movement in one group so balances are read and written consistently. */
export async function lockGroup(tx: Tx, groupId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'payments:' + groupId}, 0))`;
}

function allocate(splits: Split[], amount: bigint) {
  const parts: { split: Split; amount: bigint }[] = [];
  let left = amount;
  for (const split of splits) {
    if (left === 0n) break;
    const take = split.outstanding < left ? split.outstanding : left;
    if (take > 0n) parts.push({ split, amount: take });
    left -= take;
  }
  return parts;
}

/**
 * Applies `amount` from payer to receiver: first cancels the reverse direction against the forward
 * one (balanced NETTING batch), then records PAYMENT rows on the forward splits, oldest first.
 */
async function settle(
  tx: Tx,
  input: {
    groupId: string;
    payer: string;
    receiver: string;
    amount: bigint;
    transactionId: string;
    actor: string;
  },
) {
  const splits = await pairSplits(tx, input.groupId, input.payer, input.receiver);
  const net = netOf(splits, input.payer);
  if (input.amount > net) {
    throw conflict('The debt changed; refresh and try again', 'debt_changed');
  }
  const forward = splits.filter((s) => s.payer === input.payer);
  const reverse = splits.filter((s) => s.payer === input.receiver);
  const reverseTotal = reverse.reduce((sum, s) => sum + s.outstanding, 0n);
  const rows: Prisma.PaymentSettlementCreateManyInput[] = [];
  const row = (split: Split, amount: bigint, type: 'PAYMENT' | 'NETTING', batch?: string) =>
    rows.push({
      transactionId: input.transactionId,
      billSplitId: split.id,
      type: split.refund ? 'REFUND' : type,
      amount,
      nettingBatchId: batch ?? null,
      idempotencyKey: `${input.transactionId}:${rows.length}`,
      createdByMemberId: input.actor,
    });
  const remaining = new Map(forward.map((s) => [s.id, s.outstanding]));
  if (reverseTotal > 0n) {
    const batch = randomUUID();
    for (const split of reverse) row(split, split.outstanding, 'NETTING', batch);
    for (const part of allocate(forward, reverseTotal)) {
      row(part.split, part.amount, 'NETTING', batch);
      remaining.set(part.split.id, remaining.get(part.split.id)! - part.amount);
    }
  }
  const afterNetting = forward.map((s) => ({ ...s, outstanding: remaining.get(s.id)! }));
  for (const part of allocate(afterNetting, input.amount)) row(part.split, part.amount, 'PAYMENT');
  await tx.paymentSettlement.createMany({ data: rows });
}

/** PENDING requests whose debt changed or expired are no longer valid; paid ones become SETTLED. */
export async function refreshRequests(tx: Tx, groupId: string) {
  const open = await tx.paymentRequest.findMany({ where: { groupId, status: 'PENDING' } });
  for (const request of open) {
    const net = await netDebt(tx, groupId, request.payerMemberId, request.receiverMemberId);
    const status =
      net === 0n ? 'SETTLED' : net !== request.amount || request.expiresAt <= new Date() ? 'EXPIRED' : null;
    if (status) await tx.paymentRequest.update({ where: { id: request.id }, data: { status } });
  }
}

async function groupMember(tx: Tx, groupId: string, memberId: string) {
  const member = await tx.groupMember.findFirst({
    where: { id: memberId, groupId },
    include: { user: { select: { displayName: true, avatarKey: true } } },
  });
  if (!member) throw notFound('Member not found', 'member_not_found');
  return member;
}

export async function postSystem(
  tx: Tx,
  groupId: string,
  content: string,
  metadata: Prisma.InputJsonObject,
  planId?: string,
) {
  await tx.groupMessage.create({
    data: { groupId, type: 'SYSTEM', content, planId: planId ?? null, metadata },
  });
  if (planId) await tx.planMessage.create({ data: { planId, type: 'SYSTEM', content, metadata } });
}

const person = (member: {
  id: string;
  userId: string;
  user: { displayName: string; avatarKey: string | null };
}) => ({
  memberId: member.id,
  userId: member.userId,
  displayName: member.user.displayName,
  avatarKey: member.user.avatarKey,
});

function inTransaction<T>(fn: (tx: Tx) => Promise<T>) {
  return db.$transaction(fn, { maxWait: 5_000, timeout: 20_000 });
}

// ---------------------------------------------------------------------------- PM-01 requests

// US-03: the receiver is paid through the simulated MoMo wallet mapped to their account.
const receiverWithWallet = {
  include: {
    user: {
      select: { displayName: true, avatarKey: true, wallet: { select: { phoneNumber: true, mode: true } } },
    },
  },
} satisfies Prisma.GroupMemberDefaultArgs;

/** The receiver's wallet as shown in screens 19, 21 and 22: masked phone, never the full number. */
function receiverWallet(member: { user: { wallet: { phoneNumber: string; mode: string } | null } }) {
  const wallet = member.user.wallet;
  if (!wallet) return null;
  return { walletMode: wallet.mode.toLowerCase(), phoneNumber: `••• ${wallet.phoneNumber.slice(-4)}` };
}

const requestInclude = {
  payer: { include: { user: { select: { displayName: true, avatarKey: true } } } },
  receiver: receiverWithWallet,
  plan: { select: { id: true, title: true } },
} satisfies Prisma.PaymentRequestInclude;

function publicRequest(r: Prisma.PaymentRequestGetPayload<{ include: typeof requestInclude }>) {
  return {
    id: r.id,
    groupId: r.groupId,
    plan: r.plan,
    payer: person(r.payer),
    receiver: person(r.receiver),
    receiverWallet: receiverWallet(r.receiver),
    amount: r.amount.toString(),
    message: r.message,
    status: r.status,
    expiresAt: r.expiresAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
  };
}

/**
 * The caller (who is owed money) asks each payer to pay their current net debt. A pair with an
 * open request for the same amount reuses it, so sending twice never creates two requests.
 */
export async function createPaymentRequests(userId: string, groupId: string, body: unknown) {
  const input = parse(requestInput, body);
  const me = await requireGroupMember(userId, groupId);
  return inTransaction(async (tx) => {
    await lockGroup(tx, groupId);
    await refreshRequests(tx, groupId);
    if (input.planId) {
      const plan = await tx.plan.findFirst({ where: { id: input.planId, groupId }, select: { id: true } });
      if (!plan) throw notFound('Plan not found', 'plan_not_found');
    }
    // Payers are asked to pay into the caller's mapped MoMo wallet, so it must exist (US-03).
    await resolveRecipientWallet(userId, groupId, me.id, tx);
    const receiver = await groupMember(tx, groupId, me.id);
    const group = await tx.group.findUniqueOrThrow({ where: { id: groupId }, select: { name: true } });
    const results = [];
    for (const payerId of [...new Set(input.payerMemberIds)]) {
      if (payerId === me.id) throw badRequest('You cannot request money from yourself', 'invalid_payment');
      const payer = await groupMember(tx, groupId, payerId);
      const splits = await pairSplits(tx, groupId, payerId, me.id);
      const amount = netOf(splits, payerId);
      if (amount === 0n) throw conflict(`${payer.user.displayName} no longer owes you`, 'debt_changed');
      const existing = await tx.paymentRequest.findFirst({
        where: { groupId, payerMemberId: payerId, receiverMemberId: me.id, status: 'PENDING' },
        include: requestInclude,
      });
      if (existing) {
        results.push({ ...publicRequest(existing), created: false });
        continue;
      }
      const message =
        input.message ??
        `${payer.user.displayName} ơi, bạn chuyển lại ${formatVnd(amount)} cho ${receiver.user.displayName} nha. Chi tiết trong nhóm ${group.name}.`;
      const created = await tx.paymentRequest.create({
        data: {
          groupId,
          planId: input.planId ?? null,
          payerMemberId: payerId,
          receiverMemberId: me.id,
          amount,
          message,
          idempotencyKey: randomUUID(),
          expiresAt: new Date(Date.now() + REQUEST_TTL_MS),
          items: {
            create: splits.map((s) => ({
              billSplitId: s.id,
              direction: s.payer === payerId ? 'FORWARD' : 'REVERSE',
              outstandingAmount: s.outstanding,
              allocatedAmount: s.outstanding,
            })),
          },
        },
        include: requestInclude,
      });
      await postSystem(
        tx,
        groupId,
        `${receiver.user.displayName} đã gửi yêu cầu thanh toán ${formatVnd(amount)} cho ${payer.user.displayName}.`,
        { kind: 'PAYMENT_REQUEST', paymentRequestId: created.id },
        input.planId,
      );
      results.push({ ...publicRequest(created), created: true });
    }
    return { requests: results };
  });
}

/** Open requests the caller sent or received; stale ones are expired first. */
export async function listPaymentRequests(userId: string, groupId: string) {
  const me = await requireGroupMember(userId, groupId);
  return inTransaction(async (tx) => {
    await lockGroup(tx, groupId);
    await refreshRequests(tx, groupId);
    const rows = await tx.paymentRequest.findMany({
      where: { groupId, status: 'PENDING', OR: [{ payerMemberId: me.id }, { receiverMemberId: me.id }] },
      include: requestInclude,
      orderBy: { createdAt: 'desc' },
    });
    return { requests: rows.map(publicRequest) };
  });
}

// ---------------------------------------------------------------------------- PM-02/03/04 transactions

const transactionInclude = {
  payer: { include: { user: { select: { displayName: true, avatarKey: true } } } },
  receiver: receiverWithWallet,
  settlements: {
    where: { type: { not: 'REVERSAL' } },
    select: { id: true, reversedBy: { select: { id: true } } },
  },
} satisfies Prisma.PaymentTransactionInclude;

type TransactionRow = Prisma.PaymentTransactionGetPayload<{ include: typeof transactionInclude }>;

/** Screen 22 data. `reversed` is true once the receiver undid a manual confirmation. */
function publicTransaction(t: TransactionRow) {
  return {
    id: t.id,
    groupId: t.groupId,
    provider: t.provider,
    status: t.status,
    amount: t.amount.toString(),
    message: t.message,
    transactionCode: t.transactionCode,
    payer: person(t.payer),
    receiver: person(t.receiver),
    receiverWallet: receiverWallet(t.receiver),
    paidAt: t.paidAt?.toISOString() ?? null,
    confirmedAt: t.confirmedAt?.toISOString() ?? null,
    createdAt: t.createdAt.toISOString(),
    reversed: t.settlements.length > 0 && t.settlements.every((s) => s.reversedBy),
  };
}

async function transactionCode(tx: Tx) {
  for (;;) {
    const code = String(randomInt(1_000_000_000, 10_000_000_000));
    if (
      !(await tx.paymentTransaction.findUnique({ where: { transactionCode: code }, select: { id: true } }))
    ) {
      return code;
    }
  }
}

async function replay(tx: Tx, key: string, check: (t: TransactionRow) => boolean) {
  const previous = await tx.paymentTransaction.findUnique({
    where: { idempotencyKey: key },
    include: transactionInclude,
  });
  if (!previous) return null;
  if (!check(previous))
    throw conflict('Idempotency key was used for a different payment', 'idempotency_conflict');
  return publicTransaction(previous);
}

/**
 * Simulated MoMo transfer from the caller's wallet. The same idempotency key always returns the
 * first result, so tapping "Xác nhận" twice moves money once.
 */
export async function transferMoney(userId: string, groupId: string, body: unknown) {
  const input = parse(transferInput, body);
  const me = await requireGroupMember(userId, groupId);
  if (input.receiverMemberId === me.id) throw badRequest('You cannot pay yourself', 'invalid_payment');
  const key = `transfer:${me.id}:${input.idempotencyKey}`;
  return inTransaction(async (tx) => {
    await lockGroup(tx, groupId);
    const same = (t: TransactionRow) =>
      t.groupId === groupId &&
      t.payerMemberId === me.id &&
      t.receiverMemberId === input.receiverMemberId &&
      t.amount === input.amount;
    const previous = await replay(tx, key, same);
    if (previous) return previous;
    // The money goes to the wallet mapped to the receiver's account (US-03); fails if it is unavailable.
    await resolveRecipientWallet(userId, groupId, input.receiverMemberId, tx);
    const payer = await groupMember(tx, groupId, me.id);
    const receiver = await groupMember(tx, groupId, input.receiverMemberId);
    const owed = await netDebt(tx, groupId, me.id, receiver.id);
    if (input.amount > owed) throw conflict('The debt changed; refresh and try again', 'debt_changed');
    const wallets = await tx.$queryRaw<{ user_id: string; balance: bigint; status: string }[]>(Prisma.sql`
      SELECT user_id, balance, status FROM wallets
      WHERE user_id IN (${payer.userId}::uuid, ${receiver.userId}::uuid) ORDER BY id FOR UPDATE`);
    const from = wallets.find((w) => w.user_id === payer.userId);
    const to = wallets.find((w) => w.user_id === receiver.userId);
    if (!from || !to || from.status !== 'ACTIVE' || to.status !== 'ACTIVE') {
      throw conflict('Wallet is not available', 'wallet_unavailable');
    }
    if (from.balance < input.amount) {
      throw new HttpError(422, 'insufficient_funds', 'Not enough money in the MoMo wallet');
    }
    await tx.wallet.update({
      where: { userId: payer.userId },
      data: { balance: { decrement: input.amount } },
    });
    await tx.wallet.update({
      where: { userId: receiver.userId },
      data: { balance: { increment: input.amount } },
    });
    const request = await tx.paymentRequest.findFirst({
      where: { groupId, payerMemberId: me.id, receiverMemberId: receiver.id, status: 'PENDING' },
      select: { id: true },
    });
    const now = new Date();
    const created = await tx.paymentTransaction.create({
      data: {
        groupId,
        paymentRequestId: request?.id ?? null,
        payerMemberId: me.id,
        receiverMemberId: receiver.id,
        provider: 'MOCK',
        transactionCode: await transactionCode(tx),
        idempotencyKey: key,
        amount: input.amount,
        message: input.message ?? null,
        status: 'SUCCESS',
        paidAt: now,
      },
    });
    await settle(tx, {
      groupId,
      payer: me.id,
      receiver: receiver.id,
      amount: input.amount,
      transactionId: created.id,
      actor: me.id,
    });
    await refreshRequests(tx, groupId);
    await postSystem(
      tx,
      groupId,
      `${payer.user.displayName} đã chuyển ${formatVnd(input.amount)} cho ${receiver.user.displayName} qua Ví MoMo (mô phỏng).`,
      { kind: 'PAYMENT', transactionId: created.id },
    );
    return publicTransaction(
      await tx.paymentTransaction.findUniqueOrThrow({
        where: { id: created.id },
        include: transactionInclude,
      }),
    );
  });
}

/** One payment result (screen 22); visible to members of the group. */
export async function getTransaction(userId: string, groupId: string, transactionId: string) {
  await requireGroupMember(userId, groupId);
  if (!id.safeParse(transactionId).success) throw notFound('Payment not found', 'payment_not_found');
  const row = await db.paymentTransaction.findFirst({
    where: { id: transactionId, groupId },
    include: transactionInclude,
  });
  if (!row) throw notFound('Payment not found', 'payment_not_found');
  return publicTransaction(row);
}

/** The caller's latest 20 payments in the group (sent or received). */
export async function listTransactions(userId: string, groupId: string) {
  const me = await requireGroupMember(userId, groupId);
  const rows = await db.paymentTransaction.findMany({
    where: { groupId, OR: [{ payerMemberId: me.id }, { receiverMemberId: me.id }] },
    include: transactionInclude,
    orderBy: { createdAt: 'desc' },
    take: 20,
  });
  return { transactions: rows.map(publicTransaction) };
}

/**
 * The receiver confirms money paid outside the app ("Đã nhận"). Debt stays until this succeeds;
 * the same idempotency key never settles twice.
 */
export async function confirmReceived(userId: string, groupId: string, body: unknown) {
  const input = parse(receivedInput, body);
  const me = await requireGroupMember(userId, groupId);
  if (input.payerMemberId === me.id)
    throw badRequest('You cannot confirm your own payment', 'invalid_payment');
  const key = `received:${me.id}:${input.idempotencyKey}`;
  return inTransaction(async (tx) => {
    await lockGroup(tx, groupId);
    const previous = await replay(
      tx,
      key,
      (t) => t.groupId === groupId && t.receiverMemberId === me.id && t.payerMemberId === input.payerMemberId,
    );
    if (previous) return previous;
    const receiver = await groupMember(tx, groupId, me.id);
    const payer = await groupMember(tx, groupId, input.payerMemberId);
    const owed = await netDebt(tx, groupId, payer.id, me.id);
    if (owed === 0n) throw conflict(`${payer.user.displayName} no longer owes you`, 'debt_changed');
    const amount = input.amount ?? owed;
    const now = new Date();
    const request = await tx.paymentRequest.findFirst({
      where: { groupId, payerMemberId: payer.id, receiverMemberId: me.id, status: 'PENDING' },
      select: { id: true },
    });
    const created = await tx.paymentTransaction.create({
      data: {
        groupId,
        paymentRequestId: request?.id ?? null,
        payerMemberId: payer.id,
        receiverMemberId: me.id,
        provider: 'MANUAL',
        transactionCode: await transactionCode(tx),
        idempotencyKey: key,
        amount,
        status: 'SUCCESS',
        paidAt: now,
        confirmedByMemberId: me.id,
        confirmedAt: now,
      },
    });
    await settle(tx, {
      groupId,
      payer: payer.id,
      receiver: me.id,
      amount,
      transactionId: created.id,
      actor: me.id,
    });
    await refreshRequests(tx, groupId);
    await postSystem(
      tx,
      groupId,
      `${receiver.user.displayName} đã xác nhận nhận ${formatVnd(amount)} từ ${payer.user.displayName}.`,
      { kind: 'PAYMENT_CONFIRMED', transactionId: created.id },
    );
    return publicTransaction(
      await tx.paymentTransaction.findUniqueOrThrow({
        where: { id: created.id },
        include: transactionInclude,
      }),
    );
  });
}

/** The receiver undoes a manual confirmation: every settlement row is reversed and the debt returns. */
export async function undoReceived(userId: string, groupId: string, transactionId: string) {
  const me = await requireGroupMember(userId, groupId);
  if (!id.safeParse(transactionId).success) throw notFound('Payment not found', 'payment_not_found');
  return inTransaction(async (tx) => {
    await lockGroup(tx, groupId);
    const row = await tx.paymentTransaction.findFirst({
      where: { id: transactionId, groupId },
      include: transactionInclude,
    });
    if (!row) throw notFound('Payment not found', 'payment_not_found');
    if (row.provider !== 'MANUAL') throw conflict('Only a manual confirmation can be undone', 'not_undoable');
    if (row.receiverMemberId !== me.id) throw new HttpError(403, 'forbidden', 'Only the receiver can undo');
    const open = await tx.paymentSettlement.findMany({
      where: { transactionId, type: { not: 'REVERSAL' }, reversedBy: null },
    });
    if (open.length) {
      await tx.paymentSettlement.createMany({
        data: open.map((s) => ({
          transactionId,
          billSplitId: s.billSplitId,
          type: 'REVERSAL',
          amount: s.amount,
          reversalOfId: s.id,
          idempotencyKey: `${s.id}:undo`,
          createdByMemberId: me.id,
        })),
      });
      await postSystem(
        tx,
        groupId,
        `${row.receiver.user.displayName} đã hoàn tác xác nhận ${formatVnd(row.amount)} từ ${row.payer.user.displayName}.`,
        { kind: 'PAYMENT_UNDONE', transactionId },
      );
    }
    return publicTransaction(
      await tx.paymentTransaction.findUniqueOrThrow({
        where: { id: transactionId },
        include: transactionInclude,
      }),
    );
  });
}

/**
 * DB-04: called inside the transaction that confirms a revised bill. Serializes with payments,
 * expires payment requests whose amount changed and tells the group what happened.
 */
export async function afterBillRevised(
  tx: Tx,
  input: { groupId: string; planId: string; content: string; metadata: Prisma.InputJsonObject },
) {
  await refreshRequests(tx, input.groupId);
  await postSystem(tx, input.groupId, input.content, input.metadata, input.planId);
}
