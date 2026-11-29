import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { ORDER_RESERVATION_TTL_MS } from '@/lib/order-processing';
import { db } from '@/lib/db';
import { badRequest, conflict, HttpError, notFound } from '@/lib/http';
import { requireGroupMember } from '@/features/users';
import { requireAiConsent } from '@/features/groups';
import { buildOrder, fixtureChat, type OrderInput } from './ai';
import { priceItem, type CatalogItem } from './pricing';
import { assertCredentialFree } from './credential-guard';
import { ambiguityDetails, classifyAction } from './reconcile';
import {
  addItemInput,
  confirmInput,
  generationInput,
  input,
  itemInput,
  resolutionInput,
  uuid,
  type Output,
} from './schema';

type Tx = Omit<typeof db, '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'>;
const include = {
  orderMenus: { orderBy: { menuId: 'asc' }, select: { menuId: true } },
  items: {
    include: { sources: { orderBy: { messageId: 'asc' } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  ambiguities: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
} as const satisfies Prisma.OrderInclude;
type OrderRow = Prisma.OrderGetPayload<{ include: typeof include }>;

function validId(id: string) {
  if (!uuid.safeParse(id).success) throw notFound('Resource not found');
}

async function transaction<T>(fn: (tx: Tx) => Promise<T>) {
  try {
    return await db.$transaction(fn, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 5000,
      timeout: 20000,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2034', 'P2002'].includes(error.code)) {
      throw conflict('Order changed concurrently; retry');
    }
    throw error;
  }
}

async function access(tx: Tx, userId: string, planId: string, write = false) {
  validId(planId);
  const plan = await tx.plan.findUnique({ where: { id: planId } });
  if (!plan) throw notFound('Plan not found');
  const member = await requireGroupMember(userId, plan.groupId, tx);
  if (write && member.id !== plan.buyerMemberId) {
    throw new HttpError(403, 'buyer_required', 'Only the buyer can change the order');
  }
  if (write && plan.status !== 'ACTIVE') throw conflict('Plan is not active');
  if (write && plan.purchasesClosedAt) throw conflict('Purchases are closed', 'purchases_closed');
  return { plan, member };
}

// Deterministic ordering is needed for the post-inference snapshot comparison.
async function catalogFor(tx: Tx, planId: string, linkedMenuIds?: string[]) {
  const menus = await tx.menu.findMany({
    where: { planId, processingStatus: 'READY', ...(linkedMenuIds ? { id: { in: linkedMenuIds } } : {}) },
    orderBy: { id: 'asc' },
    include: {
      items: {
        where: { isAvailable: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: { options: { where: { isAvailable: true }, orderBy: { id: 'asc' } } },
      },
    },
  });
  if (!menus.length) throw notFound('No ready menus in plan');
  const menuIds = menus.map((menu) => menu.id);
  if (linkedMenuIds && linkedMenuIds.length !== menuIds.length) {
    throw conflict('Order menu is no longer ready; regenerate the order');
  }
  const catalog: CatalogItem[] = menus.flatMap((menu) =>
    menu.items.map((item) => ({
      id: item.id,
      menuId: menu.id,
      merchantName: menu.merchantName,
      name: item.name,
      basePrice: item.basePrice.toString(),
      options: item.options.map((option) => ({
        id: option.id,
        name: option.name,
        optionType: option.optionType,
        additionalPrice: option.additionalPrice.toString(),
      })),
    })),
  );
  return { menuIds, catalog };
}

function linkedMenus(order: OrderRow) {
  return order.orderMenus.map((link) => link.menuId);
}

async function activeMembers(tx: Tx, groupId: string) {
  return tx.groupMember.findMany({
    where: { groupId, status: 'ACTIVE' },
    orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
    select: { id: true, user: { select: { displayName: true } } },
  });
}

async function latestMessage(tx: Tx, planId: string) {
  return tx.planMessage.findFirst({
    where: { planId, type: 'USER' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  });
}

async function prepare(tx: Tx, userId: string, planId: string, testMode: boolean, fromMessageId?: string) {
  const { plan } = await access(tx, userId, planId, true);
  if (!testMode) await requireAiConsent(tx, plan.groupId);
  const { menuIds, catalog } = await catalogFor(tx, planId);
  if (!catalog.length) throw badRequest('Menus have no available items');
  if (catalog.length > 500) throw badRequest('Too many available menu items for one order');
  const members = await activeMembers(tx, plan.groupId);
  if (testMode) {
    if (fromMessageId) throw badRequest('History selection is only available for real chat');
    const ids = [plan.buyerMemberId, ...members.filter((m) => m.id !== plan.buyerMemberId).map((m) => m.id)];
    const data = fixtureChat(catalog, ids);
    if (JSON.stringify(data).length > 100000)
      throw badRequest(
        'Order AI input exceeds 100000 characters; select a shorter history or use a new plan',
        'order_input_limit',
      );
    assertCredentialFree(data);
    return { data, menuIds, cursor: null };
  }
  if (
    fromMessageId &&
    !(await tx.planMessage.findFirst({
      where: { id: fromMessageId, planId, type: 'USER' },
      select: { id: true },
    }))
  ) {
    throw badRequest('History start must be a USER message in this plan', 'invalid_history_start');
  }
  const messages = await tx.planMessage.findMany({
    where: { planId, type: 'USER' },
    ...(fromMessageId ? { cursor: { id: fromMessageId } } : {}),
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 201,
    select: { id: true, senderMemberId: true, content: true, createdAt: true },
  });
  if (messages.length > 200)
    throw badRequest(
      'Select a history start and acknowledge excluded earlier messages, or use a new plan (maximum 200 messages)',
      'order_history_limit',
    );
  const memberIds = new Set(members.map((m) => m.id));
  const data: OrderInput = {
    catalog,
    members: members.map((m) => ({ id: m.id, name: m.user.displayName })),
    messages: messages.flatMap((m) =>
      m.senderMemberId && memberIds.has(m.senderMemberId)
        ? [{ id: m.id, memberId: m.senderMemberId, content: m.content, createdAt: m.createdAt.toISOString() }]
        : [],
    ),
  };
  if (!data.messages.length) throw badRequest('No eligible plan messages');
  if (JSON.stringify(data).length > 100000) throw badRequest('Order AI input is too large');
  assertCredentialFree(data);
  return { data, menuIds, cursor: messages.at(-1)?.id ?? null };
}

export function validateResult(data: OrderInput, output: Output) {
  assertCredentialFree(data);
  assertCredentialFree(output);
  const members = data.members.map((m) => m.id);
  const messages = new Map(data.messages.map((m) => [m.id, m]));
  const catalogIds = new Set(data.catalog.map((item) => item.id));
  const lines = output.lines.map((line) => {
    const seen = new Set<string>();
    for (const source of line.sources) {
      const message = messages.get(source.messageId);
      if (!message || seen.has(source.messageId)) throw badRequest('Invalid source message');
      if (source.sourceType !== 'REFERENCE' && message.memberId !== line.memberId) {
        throw badRequest('Invalid source member');
      }
      seen.add(source.messageId);
    }
    if (!line.sources.some((source) => messages.get(source.messageId)?.memberId === line.memberId)) {
      throw badRequest('Missing member source');
    }
    return { ...priceItem(line, data.catalog, members), isChanged: line.isChanged, sources: line.sources };
  });
  const ambiguities = output.needsChoice.map((entry) => {
    if (
      messages.get(entry.sourceMessageId)?.memberId !== entry.memberId ||
      !members.includes(entry.memberId) ||
      new Set(entry.candidateMenuItemIds).size !== entry.candidateMenuItemIds.length ||
      entry.candidateMenuItemIds.some((id) => !catalogIds.has(id))
    ) {
      throw badRequest('Invalid order ambiguity');
    }
    if (entry.repair) {
      if (
        messages.get(entry.repair.originalMessageId)?.memberId !== entry.memberId ||
        entry.repair.relatedMenuItemIds.some((id) => !catalogIds.has(id)) ||
        (entry.repair.targetMenuItemId && !catalogIds.has(entry.repair.targetMenuItemId))
      ) {
        throw badRequest('Invalid deterministic repair');
      }
    }
    return entry;
  });
  return { lines, ambiguities };
}

function testModeEnabled() {
  if (process.env.AI_ORDER_TEST_MODE !== 'true') return false;
  if (process.env.NODE_ENV === 'production') {
    throw new HttpError(503, 'test_mode_disabled', 'Order test mode is local only');
  }
  return true;
}

export async function generateOrder(
  userId: string,
  planId: string,
  body: unknown = {},
  previousId?: string,
  signal?: AbortSignal,
) {
  const selection = input(generationInput, body);
  function checkCancelled() {
    if (signal?.aborted) throw new HttpError(408, 'order_request_cancelled', 'Order request was cancelled');
  }
  checkCancelled();
  const testMode = testModeEnabled();
  const prepared = await transaction(async (tx) => {
    // Check access before looking up an existing version or its selected history.
    await access(tx, userId, planId, true);
    let fromMessageId = 'fromMessageId' in selection ? selection.fromMessageId : undefined;
    if (previousId) {
      const previous = await findOrder(tx, planId, previousId);
      if (previous.status === 'SUPERSEDED') throw conflict('Order is superseded');
      fromMessageId ??= previous.historyStartMessageId ?? undefined;
    }
    const snapshot = await prepare(tx, userId, planId, testMode, fromMessageId);
    if (testMode) return { ...snapshot, orderId: null, fromMessageId };
    const now = Date.now();
    await tx.order.updateMany({
      where: {
        planId,
        status: 'DRAFT',
        processingStatus: 'PROCESSING',
        updatedAt: { lt: new Date(now - ORDER_RESERVATION_TTL_MS) },
      },
      data: { processingStatus: 'FAILED' },
    });
    const running = await tx.order.findFirst({
      where: { planId, status: 'DRAFT', processingStatus: 'PROCESSING' },
    });
    if (running) throw conflict('Order generation already running');
    const attempts = await tx.order.count({
      where: { planId, createdAt: { gte: new Date(now - 86400000) } },
    });
    if (attempts >= 20) throw new HttpError(429, 'order_rate_limit', 'Daily order generation limit reached');
    const last = await tx.order.findFirst({ where: { planId }, orderBy: { version: 'desc' } });
    const order = await tx.order.create({
      data: {
        planId,
        version: (last?.version ?? 0) + 1,
        processingStatus: 'PROCESSING',
        historyStartMessageId: fromMessageId,
        orderMenus: { create: snapshot.menuIds.map((menuId) => ({ menuId })) },
      },
    });
    return { ...snapshot, orderId: order.id, fromMessageId };
  });
  try {
    const beforeInference = testMode
      ? undefined
      : () =>
          transaction(async (tx) => {
            const { plan } = await access(tx, userId, planId, true);
            await requireAiConsent(tx, plan.groupId);
          });
    checkCancelled();
    const { output, provider } = await buildOrder(prepared.data, beforeInference, signal);
    checkCancelled();
    const result = validateResult(prepared.data, output);
    if (!prepared.orderId) {
      return {
        testMode: true,
        persisted: false,
        provider,
        menuIds: prepared.menuIds,
        messages: prepared.data.messages,
        lines: result.lines.map((line) => ({ ...line, unitPrice: line.unitPrice.toString() })),
        ambiguities: result.ambiguities,
        subtotal: result.lines
          .reduce((sum, line) => sum + line.unitPrice * BigInt(line.quantity), 0n)
          .toString(),
      };
    }
    const orderId = prepared.orderId;
    return await transaction(async (tx) => {
      checkCancelled();
      const current = await prepare(tx, userId, planId, false, prepared.fromMessageId);
      const snapshot = { data: prepared.data, menuIds: prepared.menuIds, cursor: prepared.cursor };
      if (JSON.stringify(current) !== JSON.stringify(snapshot)) {
        throw conflict('Plan messages or menu changed during generation; retry');
      }
      const reserved = await findOrder(tx, planId, orderId);
      if (
        reserved.status !== 'DRAFT' ||
        reserved.processingStatus !== 'PROCESSING' ||
        reserved.updatedAt.getTime() < Date.now() - ORDER_RESERVATION_TTL_MS
      ) {
        throw conflict('Generation reservation expired');
      }
      const persistedLines = [];
      for (const { sources, ...line } of result.lines) {
        const saved = await tx.orderItem.create({ data: { ...line, orderId, sources: { create: sources } } });
        persistedLines.push({ ...saved, sources });
      }
      for (const entry of result.ambiguities) {
        const repair = entry.repair;
        const targets = repair?.targetMenuItemId
          ? persistedLines.filter(
              (line) =>
                line.memberId === entry.memberId &&
                line.menuItemId === repair.targetMenuItemId &&
                line.sources.some(
                  (source) =>
                    source.sourceType !== 'REFERENCE' &&
                    [repair.originalMessageId, entry.sourceMessageId].includes(source.messageId),
                ),
            )
          : [];
        const linked = targets.length === 1 ? targets[0].id : null;
        // If a deterministic target is no longer uniquely identifiable, fail closed for ADD.
        const details = {
          ...ambiguityDetails(prepared.data, entry),
          ...(repair
            ? {
                repairMode: repair.mode === 'UPDATE' && !linked ? 'REVIEW' : repair.mode,
                originalMessageId: repair.originalMessageId,
                relatedMenuItemIds: repair.relatedMenuItemIds,
              }
            : {}),
        };
        await tx.orderAmbiguity.create({
          data: {
            orderId,
            memberId: entry.memberId,
            sourceMessageId: entry.sourceMessageId,
            question: entry.question,
            candidates: entry.candidateMenuItemIds,
            orderItemId: linked,
            requestDetails: details,
          },
        });
      }
      checkCancelled();
      const order = await tx.order.update({
        where: { id: orderId },
        data: { processingStatus: 'READY', lastProcessedMessageId: prepared.cursor },
        include,
      });
      return { testMode: false, persisted: true, provider, order: publicOrder(order, prepared.cursor) };
    });
  } catch (error) {
    if (prepared.orderId) {
      await db.order
        .updateMany({
          where: { id: prepared.orderId, status: 'DRAFT', processingStatus: 'PROCESSING' },
          data: { processingStatus: 'FAILED' },
        })
        .catch(() => {
          // Preserve the original error; stale reservations are reclaimed on the next attempt.
        });
    }
    throw error;
  }
}

async function findOrder(tx: Tx, planId: string, orderId: string) {
  validId(orderId);
  const order = await tx.order.findFirst({ where: { id: orderId, planId }, include });
  if (!order) throw notFound('Order not found');
  return order;
}

// Hash all persisted order content, including line/source/choice changes and repricing.
function orderRevision(order: OrderRow) {
  return createHash('sha256')
    .update(JSON.stringify(order, (_key, value) => (typeof value === 'bigint' ? value.toString() : value)))
    .digest('hex');
}

function publicOrder(order: OrderRow, cursor: string | null) {
  assertCredentialFree(order);
  const { orderMenus, ...rest } = order;
  return {
    ...rest,
    revision: orderRevision(order),
    menuIds: orderMenus.map((link) => link.menuId),
    hasNewMessages: cursor !== order.lastProcessedMessageId,
    items: order.items.map((line) => ({
      ...line,
      unitPrice: line.unitPrice.toString(),
      totalPrice: (line.unitPrice * BigInt(line.quantity)).toString(),
      sourceMessageIds: line.sources.map((source) => source.messageId),
    })),
    subtotal: order.items.reduce((sum, line) => sum + line.unitPrice * BigInt(line.quantity), 0n).toString(),
  };
}

export async function listOrders(userId: string, planId: string) {
  return transaction(async (tx) => {
    await access(tx, userId, planId);
    const cursor = (await latestMessage(tx, planId))?.id ?? null;
    const orders = await tx.order.findMany({ where: { planId }, include, orderBy: { version: 'desc' } });
    return { orders: orders.map((order) => publicOrder(order, cursor)) };
  });
}

export async function getOrder(userId: string, planId: string, orderId: string) {
  return transaction(async (tx) => {
    await access(tx, userId, planId);
    const order = await findOrder(tx, planId, orderId);
    return publicOrder(order, (await latestMessage(tx, planId))?.id ?? null);
  });
}

async function requireCurrentDraft(tx: Tx, order: OrderRow) {
  const newer = await tx.order.findFirst({
    where: {
      planId: order.planId,
      version: { gt: order.version },
      OR: [
        { status: 'CONFIRMED' },
        {
          status: 'DRAFT',
          OR: [
            { processingStatus: { in: ['READY', 'PENDING'] } },
            {
              processingStatus: 'PROCESSING',
              updatedAt: { gte: new Date(Date.now() - ORDER_RESERVATION_TTL_MS) },
            },
          ],
        },
      ],
    },
    select: { id: true },
  });
  if (newer) throw conflict('A newer order exists; refresh the order', 'stale_order_version');
}

async function editable(tx: Tx, userId: string, planId: string, orderId: string) {
  const { plan } = await access(tx, userId, planId, true);
  const order = await findOrder(tx, planId, orderId);
  if (order.status !== 'DRAFT' || order.processingStatus !== 'READY') throw conflict('Order is not editable');
  await requireCurrentDraft(tx, order);
  if (await tx.bill.count({ where: { orderId, status: { not: 'DISCARDED' } } }))
    throw conflict('Order already has a bill');
  return { plan, order };
}

function optionIds(value: Prisma.JsonValue): string[] {
  if (!Array.isArray(value)) throw conflict('Invalid stored options');
  return value.map((option) => {
    if (typeof option !== 'object' || !option || Array.isArray(option) || typeof option.id !== 'string') {
      throw conflict('Invalid stored option');
    }
    return option.id;
  });
}

function sameOptions(expected: CatalogItem['options'], value: Prisma.JsonValue) {
  if (!Array.isArray(value) || value.length !== expected.length) return false;
  return expected.every((option) =>
    value.some(
      (stored) =>
        stored !== null &&
        typeof stored === 'object' &&
        !Array.isArray(stored) &&
        stored.id === option.id &&
        stored.name === option.name &&
        stored.optionType === option.optionType &&
        stored.additionalPrice === option.additionalPrice,
    ),
  );
}

async function refresh(tx: Tx, planId: string, orderId: string) {
  await tx.order.update({ where: { id: orderId }, data: { updatedAt: new Date() } });
  return publicOrder(await findOrder(tx, planId, orderId), (await latestMessage(tx, planId))?.id ?? null);
}

export async function addItem(userId: string, planId: string, orderId: string, body: unknown) {
  const { clientRequestId, ...line } = input(addItemInput, body);
  const requestHash = createHash('sha256')
    .update(
      JSON.stringify([
        line.memberId,
        line.menuItemId,
        line.quantity,
        [...line.optionIds].sort(),
        line.note ?? null,
      ]),
    )
    .digest('hex');
  return transaction(async (tx) => {
    if (clientRequestId) {
      // Check authorization and order scope before exposing a replay, even for a confirmed order.
      await access(tx, userId, planId, true);
      const existing = await findOrder(tx, planId, orderId);
      const previous = await tx.orderItemAddRequest.findUnique({
        where: { orderId_clientRequestId: { orderId, clientRequestId } },
      });
      if (previous) {
        if (previous.requestHash !== requestHash) {
          throw conflict('Client request ID already used for a different item', 'idempotency_conflict');
        }
        return publicOrder(existing, (await latestMessage(tx, planId))?.id ?? null);
      }
    }
    const { plan, order } = await editable(tx, userId, planId, orderId);
    const { catalog } = await catalogFor(tx, planId, linkedMenus(order));
    const members = await activeMembers(tx, plan.groupId);
    const data = priceItem(
      line,
      catalog,
      members.map((m) => m.id),
    );
    await tx.orderItem.create({ data: { ...data, orderId, isChanged: true } });
    if (clientRequestId) {
      await tx.orderItemAddRequest.create({ data: { orderId, clientRequestId, requestHash } });
    }
    return refresh(tx, planId, orderId);
  });
}

export async function updateItem(
  userId: string,
  planId: string,
  orderId: string,
  itemId: string,
  body: unknown,
) {
  validId(itemId);
  const patch = input(itemInput.partial(), body);
  if (!Object.keys(patch).length) throw badRequest('No item fields supplied');
  return transaction(async (tx) => {
    const { plan, order } = await editable(tx, userId, planId, orderId);
    const old = order.items.find((line) => line.id === itemId);
    if (!old) throw notFound('Order item not found');
    const line = input(itemInput, {
      memberId: old.memberId,
      menuItemId: old.menuItemId,
      quantity: old.quantity,
      optionIds:
        patch.menuItemId && patch.menuItemId !== old.menuItemId ? [] : optionIds(old.selectedOptions),
      note: old.note,
      ...patch,
    });
    const { catalog } = await catalogFor(tx, planId, linkedMenus(order));
    const members = await activeMembers(tx, plan.groupId);
    const data = priceItem(
      line,
      catalog,
      members.map((m) => m.id),
    );
    if (data.memberId !== old.memberId) {
      if (order.ambiguities.some((entry) => entry.orderItemId === itemId && entry.status === 'OPEN')) {
        throw conflict('Resolve linked choices before transferring the item');
      }
      // Manual reassignment is not a chat request from the new owner. Detach old sources
      // and historical resolved choices, retaining the choice's original audit record.
      await tx.orderItemSource.deleteMany({ where: { orderItemId: itemId } });
      await tx.orderAmbiguity.updateMany({
        where: { orderId, orderItemId: itemId },
        data: { orderItemId: null },
      });
    }
    await tx.orderItem.update({ where: { id: itemId }, data: { ...data, isChanged: true } });
    return refresh(tx, planId, orderId);
  });
}

export async function deleteItem(userId: string, planId: string, orderId: string, itemId: string) {
  validId(itemId);
  return transaction(async (tx) => {
    const { order } = await editable(tx, userId, planId, orderId);
    if (!order.items.some((line) => line.id === itemId)) throw notFound('Order item not found');
    if (order.ambiguities.some((a) => a.orderItemId === itemId && a.status === 'OPEN')) {
      throw conflict('Resolve the ambiguity first');
    }
    await tx.orderAmbiguity.updateMany({
      where: { orderId, orderItemId: itemId },
      data: { orderItemId: null },
    });
    await tx.orderItemSource.deleteMany({ where: { orderItemId: itemId } });
    await tx.orderItem.delete({ where: { id: itemId } });
    return refresh(tx, planId, orderId);
  });
}

export async function resolveAmbiguity(
  userId: string,
  planId: string,
  orderId: string,
  ambiguityId: string,
  body: unknown,
) {
  validId(ambiguityId);
  const choice = input(resolutionInput, body);
  return transaction(async (tx) => {
    const { plan, order } = await editable(tx, userId, planId, orderId);
    const ambiguity = order.ambiguities.find((a) => a.id === ambiguityId);
    if (!ambiguity) throw notFound('Order ambiguity not found');
    if (ambiguity.status !== 'OPEN') throw conflict('Ambiguity already resolved');
    let orderItemId = ambiguity.orderItemId;
    const source = ambiguity.sourceMessageId
      ? await tx.planMessage.findFirst({
          where: { id: ambiguity.sourceMessageId, planId, type: 'USER', senderMemberId: ambiguity.memberId },
          select: { content: true },
        })
      : null;
    if (ambiguity.sourceMessageId && !source) throw conflict('Ambiguity source is no longer valid');
    const actionHint = source ? classifyAction(source.content) : 'UNKNOWN';
    const details =
      ambiguity.requestDetails &&
      typeof ambiguity.requestDetails === 'object' &&
      !Array.isArray(ambiguity.requestDetails)
        ? ambiguity.requestDetails
        : {};
    const recovery = details.repairMode === 'RECOVER';
    const repairRelated = Array.isArray(details.relatedMenuItemIds) ? details.relatedMenuItemIds : [];
    const relatedIds = new Set([
      ...repairRelated.filter((id): id is string => typeof id === 'string'),
      ...(Array.isArray(ambiguity.candidates)
        ? ambiguity.candidates.filter((id): id is string => typeof id === 'string')
        : []),
    ]);
    if (choice.action === 'ADD') {
      if (
        orderItemId ||
        details.repairMode === 'UPDATE' ||
        details.repairMode === 'REVIEW' ||
        (!recovery && (actionHint === 'UPDATE' || actionHint === 'REMOVE'))
      ) {
        throw badRequest('This request changes an existing item; choose UPDATE, REMOVE or DISMISS');
      }
      if (
        recovery &&
        (actionHint === 'REMOVE' ||
          !relatedIds.size ||
          order.items.some(
            (line) =>
              line.memberId === ambiguity.memberId && line.menuItemId && relatedIds.has(line.menuItemId),
          ))
      ) {
        throw conflict(
          'A related item exists; review it instead of adding a duplicate',
          'order_recovery_conflict',
        );
      }
      // A normal AI ambiguity with a matching payable line from the same message is not an independent ADD.
      if (
        !recovery &&
        order.items.some(
          (line) =>
            line.memberId === ambiguity.memberId &&
            line.menuItemId &&
            relatedIds.has(line.menuItemId) &&
            line.sources.some(
              (entry) => entry.sourceType !== 'REFERENCE' && entry.messageId === ambiguity.sourceMessageId,
            ),
        )
      ) {
        throw conflict('A related item exists; update it instead', 'order_recovery_conflict');
      }
    }
    if (choice.action === 'UPDATE' && recovery)
      throw badRequest('No original target exists; use ADD or DISMISS');
    if (choice.action === 'UPDATE' || choice.action === 'REMOVE') {
      const target = order.items.find((line) => line.id === choice.targetOrderItemId);
      if (
        !target ||
        target.memberId !== ambiguity.memberId ||
        (orderItemId && orderItemId !== target.id) ||
        (details.repairMode === 'REVIEW' &&
          relatedIds.size &&
          (!target.menuItemId || !relatedIds.has(target.menuItemId)))
      ) {
        throw badRequest('Target must be an item of this member in this order');
      }
      if (
        order.ambiguities.some(
          (entry) => entry.id !== ambiguityId && entry.orderItemId === target.id && entry.status === 'OPEN',
        )
      ) {
        throw conflict('Resolve other linked choices first');
      }
      orderItemId = target.id;
      if (choice.action === 'REMOVE') {
        // Preserve the resolution audit (including target ID and sourceMessageId), not a dangling FK.
        await tx.orderAmbiguity.updateMany({
          where: { orderId, orderItemId: target.id },
          data: { orderItemId: null },
        });
        await tx.orderItemSource.deleteMany({ where: { orderItemId: target.id } });
        await tx.orderItem.delete({ where: { id: target.id } });
        orderItemId = null;
      }
    }
    if (choice.action === 'ADD' || choice.action === 'UPDATE') {
      if (
        Array.isArray(ambiguity.candidates) &&
        ambiguity.candidates.length &&
        !ambiguity.candidates.includes(choice.menuItemId)
      ) {
        throw badRequest('Select a candidate menu item');
      }
      const { catalog } = await catalogFor(tx, planId, linkedMenus(order));
      const members = await activeMembers(tx, plan.groupId);
      const item = catalog.find((entry) => entry.id === choice.menuItemId);
      const requestedSize =
        ambiguity.requestDetails &&
        typeof ambiguity.requestDetails === 'object' &&
        !Array.isArray(ambiguity.requestDetails)
          ? ambiguity.requestDetails.size
          : undefined;
      if (requestedSize && item && !item.options.some((option) => option.optionType === 'SIZE')) {
        throw badRequest('Requested size is missing from the menu; correct the menu or dismiss the choice');
      }
      if (
        item?.options.some((option) => option.optionType === 'SIZE') &&
        !item.options.some((option) => option.optionType === 'SIZE' && choice.optionIds.includes(option.id))
      ) {
        throw badRequest('Explicitly select a size for this item');
      }
      const target =
        choice.action === 'UPDATE'
          ? order.items.find((line) => line.id === choice.targetOrderItemId)!
          : undefined;
      const data = priceItem(
        {
          memberId: ambiguity.memberId,
          menuItemId: choice.menuItemId,
          quantity: choice.quantity,
          optionIds: choice.optionIds,
          note: choice.note === undefined ? target?.note : choice.note,
        },
        catalog,
        members.map((m) => m.id),
      );
      const line = target
        ? await tx.orderItem.update({ where: { id: target.id }, data: { ...data, isChanged: true } })
        : await tx.orderItem.create({ data: { ...data, orderId, isChanged: true } });
      orderItemId = line.id;
      if (ambiguity.sourceMessageId) {
        const messageId = ambiguity.sourceMessageId;
        const existingSource = target?.sources.find((entry) => entry.messageId === messageId);
        const sourceType =
          existingSource?.sourceType === 'REQUEST'
            ? 'REQUEST'
            : choice.action === 'UPDATE' || (recovery && actionHint === 'UPDATE')
              ? 'CHANGE'
              : 'REQUEST';
        if (
          recovery &&
          typeof details.originalMessageId === 'string' &&
          details.originalMessageId !== messageId
        ) {
          const original = await tx.planMessage.findFirst({
            where: {
              id: details.originalMessageId,
              planId,
              type: 'USER',
              senderMemberId: ambiguity.memberId,
            },
            select: { id: true },
          });
          if (!original) throw conflict('Recovery source is no longer valid');
          await tx.orderItemSource.create({
            data: { orderItemId, messageId: original.id, sourceType: 'REQUEST' },
          });
        }
        // One message may already be attached to this line; preserve the single composite key.
        await tx.orderItemSource.upsert({
          where: { orderItemId_messageId: { orderItemId, messageId } },
          create: { orderItemId, messageId, sourceType },
          update: { sourceType },
        });
      }
    }
    await tx.orderAmbiguity.update({
      where: { id: ambiguityId },
      data: { orderItemId, status: 'RESOLVED', resolvedAt: new Date(), resolution: choice },
    });
    return refresh(tx, planId, orderId);
  });
}

export async function confirmOrder(userId: string, planId: string, orderId: string, body: unknown = {}) {
  const { expectedRevision } = input(confirmInput, body);
  return transaction(async (tx) => {
    const { plan, member } = await access(tx, userId, planId, true);
    const order = await findOrder(tx, planId, orderId);
    const cursor = (await latestMessage(tx, planId))?.id ?? null;
    if (order.status === 'CONFIRMED') return publicOrder(order, cursor);
    if (order.status !== 'DRAFT' || order.processingStatus !== 'READY') throw conflict('Order is not ready');
    await requireCurrentDraft(tx, order);
    if (await tx.bill.count({ where: { orderId, status: { not: 'DISCARDED' } } }))
      throw conflict('Order already has a bill');
    if (!expectedRevision || expectedRevision !== orderRevision(order)) {
      throw conflict(
        'Order revision changed or is missing; refresh before confirming',
        'order_revision_conflict',
      );
    }
    assertCredentialFree(order);
    if (!order.items.length || order.ambiguities.some((a) => a.status === 'OPEN')) {
      throw conflict('Order is empty or has unresolved choices');
    }
    if (cursor !== order.lastProcessedMessageId) throw conflict('New messages exist; regenerate the order');
    const { catalog, menuIds } = await catalogFor(tx, planId);
    if (JSON.stringify(menuIds) !== JSON.stringify(linkedMenus(order))) {
      throw conflict('Ready menus changed; regenerate the order');
    }
    const members = (await activeMembers(tx, plan.groupId)).map((m) => m.id);
    const sourceIds = [
      ...new Set(order.items.flatMap((line) => line.sources.map((source) => source.messageId))),
    ];
    const sources = await tx.planMessage.findMany({
      where: { planId, type: 'USER', id: { in: sourceIds } },
      select: { id: true, senderMemberId: true },
    });
    const sourceMembers = new Map(sources.map((source) => [source.id, source.senderMemberId]));
    for (const line of order.items) {
      if (
        line.sources.some(
          (source) =>
            !sourceMembers.has(source.messageId) ||
            (source.sourceType !== 'REFERENCE' && sourceMembers.get(source.messageId) !== line.memberId),
        )
      ) {
        throw conflict(
          'Invalid stored item sources; regenerate or correct the item',
          'invalid_order_sources',
        );
      }
      const current = priceItem(
        input(itemInput, {
          memberId: line.memberId,
          menuItemId: line.menuItemId,
          quantity: line.quantity,
          optionIds: optionIds(line.selectedOptions),
          note: line.note,
        }),
        catalog,
        members,
      );
      if (
        current.unitPrice !== line.unitPrice ||
        current.itemName !== line.itemName ||
        !sameOptions(current.selectedOptions, line.selectedOptions)
      ) {
        throw conflict('Menu changed; regenerate the order');
      }
    }
    const latest = await tx.order.findFirst({
      where: { planId, status: 'CONFIRMED' },
      orderBy: { version: 'desc' },
    });
    if (latest && latest.version >= order.version) throw conflict('A newer order is already confirmed');
    if (latest && (await tx.bill.count({ where: { orderId: latest.id, status: { not: 'DISCARDED' } } }))) {
      throw conflict('Confirmed order has a bill; use the bill revision workflow');
    }
    if (latest) await tx.order.update({ where: { id: latest.id }, data: { status: 'SUPERSEDED' } });
    await tx.order.updateMany({
      where: { planId, status: 'DRAFT', version: { lt: order.version } },
      data: { status: 'SUPERSEDED' },
    });
    const confirmed = await tx.order.update({
      where: { id: orderId },
      data: { status: 'CONFIRMED', confirmedByMemberId: member.id, confirmedAt: new Date() },
      include,
    });
    return publicOrder(confirmed, cursor);
  });
}

export function merchantLines(items: OrderRow['items']) {
  const groups = new Map<
    string,
    {
      menuItemId: string | null;
      itemName: string;
      quantity: number;
      selectedOptions: Prisma.JsonValue;
      note: string | null;
      unitPrice: string;
      totalPrice: string;
    }
  >();
  for (const item of items) {
    const key = JSON.stringify([
      item.menuItemId,
      item.itemName,
      optionIds(item.selectedOptions).sort(),
      item.note,
      item.unitPrice.toString(),
    ]);
    const previous = groups.get(key);
    const quantity = (previous?.quantity ?? 0) + item.quantity;
    groups.set(key, {
      menuItemId: item.menuItemId,
      itemName: item.itemName,
      quantity,
      selectedOptions: item.selectedOptions,
      note: item.note,
      unitPrice: item.unitPrice.toString(),
      totalPrice: (item.unitPrice * BigInt(quantity)).toString(),
    });
  }
  return [...groups.values()];
}

export async function merchantView(userId: string, planId: string, orderId: string) {
  return transaction(async (tx) => {
    await access(tx, userId, planId);
    const order = await findOrder(tx, planId, orderId);
    if (order.status !== 'CONFIRMED') throw conflict('Only confirmed orders have a merchant view');
    assertCredentialFree(order);
    const menuItems = await tx.menuItem.findMany({
      where: {
        id: { in: order.items.flatMap((line) => (line.menuItemId ? [line.menuItemId] : [])) },
        menuId: { in: linkedMenus(order) },
      },
      select: { id: true, menu: { select: { id: true, merchantName: true } } },
    });
    const menuByItem = new Map(menuItems.map((item) => [item.id, item.menu]));
    const groups = new Map<
      string,
      { menuId: string; merchantName: string | null; items: OrderRow['items'] }
    >();
    for (const line of order.items) {
      const menu = line.menuItemId && menuByItem.get(line.menuItemId);
      if (!menu) throw conflict('Merchant of an order item cannot be verified', 'merchant_unresolved');
      const group = groups.get(menu.id) ?? { menuId: menu.id, merchantName: menu.merchantName, items: [] };
      group.items.push(line);
      groups.set(menu.id, group);
    }
    const menuGroups = [...groups.values()]
      .sort((a, b) => a.menuId.localeCompare(b.menuId))
      .map(({ items, ...menu }) => ({
        ...menu,
        lines: merchantLines(items),
        subtotal: items.reduce((sum, line) => sum + line.unitPrice * BigInt(line.quantity), 0n).toString(),
      }));
    assertCredentialFree(menuGroups);
    return {
      orderId,
      menuGroups,
      lines: merchantLines(order.items),
      subtotal: order.items
        .reduce((sum, line) => sum + line.unitPrice * BigInt(line.quantity), 0n)
        .toString(),
    };
  });
}
