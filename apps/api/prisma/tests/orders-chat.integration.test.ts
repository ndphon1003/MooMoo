import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { issueToken } from '../../src/features/users/auth';
import { PATCH as changeConsent } from '../../app/api/groups/[groupId]/ai-consent/route';
import { POST as createPlan } from '../../app/api/groups/[groupId]/plans/route';
import { POST as sendGroup } from '../../app/api/groups/[groupId]/messages/route';
import { POST as sendPlan } from '../../app/api/plans/[planId]/messages/route';
import { GET as getPlan } from '../../app/api/plans/[planId]/route';
import { POST as generate } from '../../app/api/plans/[planId]/orders/generate/route';
import { POST as confirm } from '../../app/api/plans/[planId]/orders/[orderId]/confirm/route';
import { POST as regenerate } from '../../app/api/plans/[planId]/orders/[orderId]/regenerate/route';
import { addItem, updateItem, deleteItem, resolveAmbiguity, merchantView, getOrder } from '@/features/orders';
import { updateItem as updateMenuItem } from '@/features/menus';
import type { OrderInput } from '@/features/orders/ai';
import type { Output } from '@/features/orders/schema';

const { send, destroy } = vi.hoisted(() => ({ send: vi.fn(), destroy: vi.fn() }));
vi.mock('@aws-sdk/client-bedrock-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@aws-sdk/client-bedrock-runtime')>();
  return {
    ...actual,
    BedrockRuntimeClient: class {
      send = send;
      destroy = destroy;
    },
  };
});

const enabled = process.env.RUN_ORDER_DB_TESTS === 'true' || process.env.CI === 'true';
function request(method: string, userId: string, body?: unknown) {
  return new Request('http://localhost/api/order-chat-test', {
    method,
    headers: { authorization: 'Bearer ' + issueToken(userId).accessToken },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function toolReply(name: string, input: unknown) {
  return { stopReason: 'tool_use', output: { message: { content: [{ toolUse: { name, input } }] } } };
}

describe.skipIf(!enabled)('Real plan chat to persisted orders on disposable PostgreSQL', () => {
  let owner: string;
  let member: string;
  let outsider: string;
  let groupId: string;
  let buyerMemberId: string;
  let otherMemberId: string;
  let groupContext: { params: Promise<{ groupId: string }> };

  beforeAll(async () => {
    const [database] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (!['moomoo', 'moomoo_order_test'].includes(database.name)) {
      throw new Error('Refusing to write order test data outside a disposable database');
    }
    vi.stubEnv('JWT_SECRET', randomBytes(32).toString('hex'));
    vi.stubEnv('AI_ORDER_TEST_MODE', 'false');
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    const users = await Promise.all(
      ['Order buyer', 'Order member', 'Order outsider'].map((displayName) =>
        db.user.create({
          data: {
            displayName,
            phoneNumber: '+199' + randomInt(1_000_000_000, 10_000_000_000),
            passwordHash: 'test-only',
          },
        }),
      ),
    );
    [owner, member, outsider] = users.map((user) => user.id);
    const group = await db.group.create({
      data: {
        name: 'Order chat integration',
        createdById: owner,
        members: { create: [{ userId: owner, role: 'OWNER' }, { userId: member }] },
      },
      include: { members: true },
    });
    groupId = group.id;
    groupContext = { params: Promise.resolve({ groupId }) };
    buyerMemberId = group.members.find((entry) => entry.userId === owner)!.id;
    otherMemberId = group.members.find((entry) => entry.userId === member)!.id;
  });

  beforeEach(async () => {
    send.mockReset();
    destroy.mockReset();
    expect((await changeConsent(request('PATCH', owner, { aiConsent: false }), groupContext)).status).toBe(
      200,
    );
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await db.$disconnect();
  });

  async function newPlan() {
    const response = await createPlan(request('POST', owner, { title: 'Order chat test' }), groupContext);
    expect(response.status).toBe(201);
    const { id: planId } = await response.json();
    const context = { params: Promise.resolve({ planId: planId as string }) };
    const menu = await db.menu.create({
      data: {
        planId,
        uploadedByMemberId: buyerMemberId,
        sourceType: 'TEXT',
        processingStatus: 'READY',
        items: {
          create: [
            { name: 'Mì bò', basePrice: 45000n },
            { name: 'Trà', basePrice: 35000n },
          ],
        },
      },
    });
    return { planId: planId as string, context, menuId: menu.id };
  }

  async function post(context: { params: Promise<{ planId: string }> }, actor: string, content: string) {
    const id = randomUUID();
    const response = await sendPlan(request('POST', actor, { content, clientMessageId: id }), context);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ id, content, type: 'USER' });
    return id;
  }

  // Simulate the buyer viewing the latest snapshot before confirming.
  async function confirmLatest(context: { params: Promise<{ planId: string; orderId: string }> }) {
    const { planId, orderId } = await context.params;
    const viewed = await getOrder(owner, planId, orderId);
    return confirm(request('POST', owner, { expectedRevision: viewed.revision }), context);
  }

  async function enableConsent() {
    expect((await changeConsent(request('PATCH', owner, { aiConsent: true }), groupContext)).status).toBe(
      200,
    );
  }

  // Exercise the real Bedrock-provider orchestration and schema validation with deterministic
  // tool responses. Only the remote network transport is mocked; chat and persistence are real.
  function mockInference(expectedIds: string[], mutate?: () => Promise<void>) {
    const inputs: OrderInput[] = [];
    send.mockImplementation(async (command) => {
      const data = JSON.parse(command.input.messages[0].content[0].text) as OrderInput;
      const name = command.input.toolConfig.toolChoice.tool.name as string;
      inputs.push(data);
      expect(data.messages.map((message) => message.id)).toEqual(expectedIds);
      const lines: Output['lines'] = [];
      const needsChoice: Output['needsChoice'] = [];
      for (const message of data.messages) {
        const item = data.catalog.find((entry) => message.content.endsWith(entry.name));
        if (item) {
          lines.push({
            memberId: message.memberId,
            menuItemId: item.id,
            quantity: 1,
            optionIds: [],
            note: null,
            isChanged: false,
            sources: [{ messageId: message.id, sourceType: 'REQUEST' }],
          });
        } else {
          needsChoice.push({
            memberId: message.memberId,
            sourceMessageId: message.id,
            question: 'Vui lòng xác nhận món.',
            candidateMenuItemIds: [],
          });
        }
      }
      if (name === 'build_order') {
        if (mutate) await mutate();
        return toolReply(name, { lines, needsChoice });
      }
      expect(name).toBe('review_order');
      return toolReply(name, {
        lines,
        needsChoice,
        coverage: data.messages.map((message) => ({
          messageId: message.id,
          disposition: 'REPRESENTED',
          relatedMessageId: null,
        })),
      });
    });
    return inputs;
  }

  it('requires consent and buyer, reads only this plan USER chat, and persists real message references', async () => {
    const { planId, context, menuId } = await newPlan();
    const first = await post(context, owner, 'Cho mình 1 Mì bò');
    const second = await post(context, member, 'Mình lấy 1 Trà');
    const third = await post(context, member, 'Cho mình thêm 1 Nước cam');
    await db.planMessage.create({ data: { planId, type: 'SYSTEM', content: 'System-only message' } });
    const another = await newPlan();
    await post(another.context, owner, 'Cho mình 1 Mì bò');
    expect(
      (await sendGroup(request('POST', owner, { content: 'Cho mình 1 Trà' }), groupContext)).status,
    ).toBe(201);

    const denied = await generate(request('POST', owner, {}), context);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ error: { code: 'ai_consent_required' } });
    expect(send).not.toHaveBeenCalled();
    expect(await db.order.count({ where: { planId } })).toBe(0);

    await enableConsent();
    expect((await generate(request('POST', member, {}), context)).status).toBe(403);
    expect((await generate(request('POST', outsider, {}), context)).status).toBe(403);
    const inputs = mockInference([first, second, third]);
    const response = await generate(request('POST', owner, {}), context);
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result).toMatchObject({
      testMode: false,
      persisted: true,
      provider: 'bedrock',
      order: {
        status: 'DRAFT',
        processingStatus: 'READY',
        menuIds: [menuId],
        subtotal: '80000',
        lastProcessedMessageId: third,
        hasNewMessages: false,
      },
    });
    expect(send).toHaveBeenCalledTimes(2);
    expect(inputs[0].messages.map((message) => message.memberId)).toEqual([
      buyerMemberId,
      otherMemberId,
      otherMemberId,
    ]);
    const saved = await db.order.findUniqueOrThrow({
      where: { id: result.order.id },
      include: { items: { include: { sources: true } }, ambiguities: true },
    });
    expect(saved.items).toHaveLength(2);
    expect(saved.items.flatMap((line) => line.sources.map((source) => source.messageId)).sort()).toEqual(
      [first, second].sort(),
    );
    expect(saved.ambiguities).toMatchObject([
      { memberId: otherMemberId, sourceMessageId: third, status: 'OPEN' },
    ]);

    const orderContext = { params: Promise.resolve({ planId, orderId: saved.id }) };
    expect((await confirmLatest(orderContext)).status).toBe(409);
    await resolveAmbiguity(owner, planId, saved.id, saved.ambiguities[0].id, { menuItemId: null });
    const fourth = await post(context, owner, 'Cho mình thêm 1 Trà');
    expect((await confirmLatest(orderContext)).status).toBe(409);

    mockInference([first, second, third, fourth]);
    const updated = await regenerate(request('POST', owner, {}), orderContext);
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({
      persisted: true,
      order: { version: 2, lastProcessedMessageId: fourth, subtotal: '115000', hasNewMessages: false },
    });
  });

  it('rejects changed plan chat during inference instead of storing an outdated result', async () => {
    const { planId, context } = await newPlan();
    const first = await post(context, owner, 'Cho mình 1 Mì bò');
    await enableConsent();
    mockInference([first], async () => {
      await post(context, member, 'Mình lấy 1 Trà');
    });
    expect((await generate(request('POST', owner, {}), context)).status).toBe(409);
    expect(await db.order.findMany({ where: { planId }, include: { items: true } })).toMatchObject([
      { processingStatus: 'FAILED', items: [] },
    ]);
  });

  it('rechecks consent before the next inference call and refuses to persist an in-flight order', async () => {
    const { planId, context } = await newPlan();
    const first = await post(context, owner, 'Cho mình 1 Mì bò');
    await enableConsent();
    mockInference([first], async () => {
      expect((await changeConsent(request('PATCH', owner, { aiConsent: false }), groupContext)).status).toBe(
        200,
      );
    });
    const response = await generate(request('POST', owner, {}), context);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'ai_consent_required' } });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await db.order.findMany({ where: { planId }, include: { items: true } })).toMatchObject([
      { processingStatus: 'FAILED', items: [] },
    ]);
  });

  it('requires explicit resolution fields, updates a size-bearing item in place and blocks stale confirmation', async () => {
    const { planId, context, menuId } = await newPlan();
    const items = await db.menuItem.findMany({ where: { menuId }, orderBy: { name: 'asc' } });
    const firstItem = items.find((entry) => entry.name === 'Mì bò')!;
    const secondItem = items.find((entry) => entry.name === 'Trà')!;
    const small = await db.menuItemOption.create({
      data: { menuItemId: firstItem.id, name: 'Nhỏ', optionType: 'SIZE', additionalPrice: 0n },
    });
    const medium = await db.menuItemOption.create({
      data: { menuItemId: firstItem.id, name: 'Vừa', optionType: 'SIZE', additionalPrice: 5000n },
    });
    const secondSmall = await db.menuItemOption.create({
      data: { menuItemId: secondItem.id, name: 'Nhỏ', optionType: 'SIZE', additionalPrice: 0n },
    });
    const first = await post(context, owner, 'Cho mình 1 Mì bò size S');
    const second = await post(context, owner, 'Cho mình thêm 1 Trà size S');
    const change = await post(context, owner, 'Đổi của tôi thành size vừa');
    await enableConsent();
    const output: Output = {
      lines: [
        {
          memberId: buyerMemberId,
          menuItemId: firstItem.id,
          quantity: 1,
          optionIds: [small.id],
          note: null,
          isChanged: false,
          sources: [{ messageId: first, sourceType: 'REQUEST' }],
        },
        {
          memberId: buyerMemberId,
          menuItemId: secondItem.id,
          quantity: 1,
          optionIds: [secondSmall.id],
          note: null,
          isChanged: false,
          sources: [{ messageId: second, sourceType: 'REQUEST' }],
        },
      ],
      needsChoice: [
        {
          memberId: buyerMemberId,
          sourceMessageId: change,
          question: 'Chọn món cần đổi',
          candidateMenuItemIds: [firstItem.id, secondItem.id],
        },
      ],
    };
    send.mockResolvedValueOnce(toolReply('build_order', output)).mockResolvedValueOnce(
      toolReply('review_order', {
        ...output,
        coverage: [first, second, change].map((messageId) => ({
          messageId,
          disposition: 'REPRESENTED',
          relatedMessageId: null,
        })),
      }),
    );
    const response = await generate(request('POST', owner, {}), context);
    expect(response.status).toBe(200);
    const { order } = await response.json();
    const item = order.items.find((entry: { menuItemId: string }) => entry.menuItemId === firstItem.id);
    const ambiguity = order.ambiguities[0];
    expect(ambiguity.requestDetails).toMatchObject({ actionHint: 'UPDATE', size: 'M' });
    await expect(
      resolveAmbiguity(owner, planId, order.id, ambiguity.id, {
        action: 'ADD',
        menuItemId: item.menuItemId,
        quantity: 1,
        optionIds: [medium.id],
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      resolveAmbiguity(owner, planId, order.id, ambiguity.id, {
        action: 'UPDATE',
        targetOrderItemId: item.id,
        menuItemId: item.menuItemId,
        optionIds: [medium.id],
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      resolveAmbiguity(owner, planId, order.id, ambiguity.id, {
        action: 'UPDATE',
        targetOrderItemId: item.id,
        menuItemId: item.menuItemId,
        quantity: 1,
        optionIds: [],
      }),
    ).rejects.toMatchObject({ status: 400 });
    const updated = await resolveAmbiguity(owner, planId, order.id, ambiguity.id, {
      action: 'UPDATE',
      targetOrderItemId: item.id,
      menuItemId: item.menuItemId,
      quantity: 1,
      optionIds: [medium.id],
    });
    expect(updated.items).toHaveLength(2);
    expect(updated.subtotal).toBe('85000');
    expect(updated.items.find((entry) => entry.id === item.id)).toMatchObject({
      id: item.id,
      quantity: 1,
      sources: expect.arrayContaining([{ orderItemId: item.id, messageId: change, sourceType: 'CHANGE' }]),
    });
    const newer = await db.order.create({
      data: {
        planId,
        version: 2,
        status: 'DRAFT',
        processingStatus: 'READY',
        lastProcessedMessageId: change,
        orderMenus: { create: { menuId } },
      },
    });
    const orderContext = { params: Promise.resolve({ planId, orderId: order.id }) };
    const stale = await confirmLatest(orderContext);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: { code: 'stale_order_version' } });
    await db.order.update({ where: { id: newer.id }, data: { processingStatus: 'FAILED' } });
    expect((await confirmLatest(orderContext)).status).toBe(200);
  });

  it('recovers an oversized history with a deliberately selected start and persists the selection', async () => {
    const { planId, context } = await newPlan();
    await db.planMessage.createMany({
      data: Array.from({ length: 201 }, (_, i) => ({
        planId,
        senderMemberId: buyerMemberId,
        content: 'Chào ' + i,
        createdAt: new Date(i * 1000),
      })),
    });
    const start = await post(context, owner, 'Cho mình 1 Mì bò');
    await enableConsent();
    const blocked = await generate(request('POST', owner, {}), context);
    expect(blocked.status).toBe(400);
    expect(await blocked.json()).toMatchObject({ error: { code: 'order_history_limit' } });
    expect(send).not.toHaveBeenCalled();
    mockInference([start]);
    const response = await generate(
      request('POST', owner, { fromMessageId: start, acknowledgeExcludedHistory: true }),
      context,
    );
    expect(response.status).toBe(200);
    const { order } = await response.json();
    expect(order).toMatchObject({
      historyStartMessageId: start,
      lastProcessedMessageId: start,
      subtotal: '45000',
    });
    mockInference([start]);
    const next = await regenerate(request('POST', owner, {}), {
      params: Promise.resolve({ planId, orderId: order.id }),
    });
    expect(next.status).toBe(200);
    expect(await next.json()).toMatchObject({ order: { historyStartMessageId: start, version: 2 } });
  });

  it('exposes the latest order processing state during inference, failure and a successful retry', async () => {
    const { planId, context, menuId } = await newPlan();
    const first = await post(context, owner, 'Cho mình 1 Mì bò');
    await enableConsent();
    async function detail(actor = owner) {
      const response = await getPlan(request('GET', actor), context);
      expect(response.status).toBe(200);
      return response.json();
    }
    expect(await detail()).toMatchObject({
      orderId: null,
      orderVersion: null,
      orderStatus: null,
      orderProcessingStatus: null,
    });
    let observedId: string | undefined;
    send.mockImplementationOnce(async () => {
      const plan = await detail(member);
      expect(plan).toMatchObject({
        orderVersion: 1,
        orderStatus: 'DRAFT',
        orderProcessingStatus: 'PROCESSING',
      });
      observedId = plan.orderId;
      throw new Error('simulated transport failure');
    });
    expect((await generate(request('POST', owner, {}), context)).status).toBe(503);
    expect(observedId).toBeTruthy();
    expect(await detail()).toMatchObject({
      orderId: observedId,
      orderVersion: 1,
      orderStatus: 'DRAFT',
      orderProcessingStatus: 'FAILED',
    });
    mockInference([first]);
    const retry = await generate(request('POST', owner, {}), context);
    expect(retry.status).toBe(200);
    const { order } = await retry.json();
    expect(await detail()).toMatchObject({
      orderId: order.id,
      orderVersion: 2,
      orderStatus: 'DRAFT',
      orderProcessingStatus: 'READY',
    });
    const expired = await db.order.create({
      data: {
        planId,
        version: 3,
        status: 'DRAFT',
        processingStatus: 'PROCESSING',
        updatedAt: new Date(Date.now() - 6 * 60_000),
        orderMenus: { create: { menuId } },
      },
    });
    expect(await detail()).toMatchObject({
      orderId: expired.id,
      orderVersion: 3,
      orderStatus: 'DRAFT',
      orderProcessingStatus: 'FAILED',
    });
    expect((await db.order.findUniqueOrThrow({ where: { id: expired.id } })).processingStatus).toBe(
      'PROCESSING',
    );
    mockInference([first]);
    const recovered = await generate(request('POST', owner, {}), context);
    expect(recovered.status).toBe(200);
    expect((await db.order.findUniqueOrThrow({ where: { id: expired.id } })).processingStatus).toBe('FAILED');
    expect(await detail()).toMatchObject({ orderVersion: 4, orderProcessingStatus: 'READY' });
  });

  it('keeps the confirmed order official when a later regeneration fails', async () => {
    const { planId, context } = await newPlan();
    const first = await post(context, owner, 'Cho mình 1 Mì bò');
    await enableConsent();
    mockInference([first]);
    const { order } = await (await generate(request('POST', owner, {}), context)).json();
    const orderContext = { params: Promise.resolve({ planId, orderId: order.id }) };
    expect((await confirmLatest(orderContext)).status).toBe(200);
    send.mockRejectedValueOnce(new Error('simulated transport failure'));
    expect((await regenerate(request('POST', owner, {}), orderContext)).status).toBe(503);
    const detail = await (await getPlan(request('GET', member), context)).json();
    expect(detail).toMatchObject({
      stage: 'ORDER_CONFIRMED',
      confirmedOrderId: order.id,
      confirmedOrderVersion: 1,
      orderVersion: 2,
      orderStatus: 'DRAFT',
      orderProcessingStatus: 'FAILED',
    });
    expect(detail.orderId).not.toBe(order.id);
    expect((await merchantView(member, planId, order.id)).subtotal).toBe('45000');
  });

  it('rejects stale draft edits and removes old owner sources on manual reassignment', async () => {
    const { planId, context, menuId } = await newPlan();
    const first = await post(context, owner, 'Cho mình 1 Mì bò');
    await enableConsent();
    mockInference([first]);
    const { order } = await (await generate(request('POST', owner, {}), context)).json();
    const item = order.items[0];
    const newer = await db.order.create({
      data: {
        planId,
        version: 2,
        status: 'DRAFT',
        processingStatus: 'READY',
        orderMenus: { create: { menuId } },
      },
    });
    await expect(updateItem(owner, planId, order.id, item.id, { quantity: 2 })).rejects.toMatchObject({
      code: 'stale_order_version',
    });
    await expect(deleteItem(owner, planId, order.id, item.id)).rejects.toMatchObject({
      code: 'stale_order_version',
    });
    await db.order.update({ where: { id: newer.id }, data: { processingStatus: 'FAILED' } });
    const choice = await db.orderAmbiguity.create({
      data: {
        orderId: order.id,
        orderItemId: item.id,
        memberId: buyerMemberId,
        sourceMessageId: first,
        question: 'Kiểm tra món',
        candidates: [],
        status: 'OPEN',
      },
    });
    await expect(
      updateItem(owner, planId, order.id, item.id, { memberId: otherMemberId }),
    ).rejects.toMatchObject({ status: 409 });
    await resolveAmbiguity(owner, planId, order.id, choice.id, { action: 'DISMISS' });
    const edited = await updateItem(owner, planId, order.id, item.id, { memberId: otherMemberId });
    expect(edited.items[0]).toMatchObject({
      id: item.id,
      memberId: otherMemberId,
      sources: [],
      isChanged: true,
    });
    expect(edited.ambiguities[0]).toMatchObject({
      id: choice.id,
      memberId: buyerMemberId,
      orderItemId: null,
    });
    const orderContext = { params: Promise.resolve({ planId, orderId: order.id }) };
    await db.orderItemSource.create({
      data: { orderItemId: item.id, messageId: first, sourceType: 'REQUEST' },
    });
    const invalid = await confirmLatest(orderContext);
    expect(invalid.status).toBe(409);
    expect(await invalid.json()).toMatchObject({ error: { code: 'invalid_order_sources' } });
    await db.orderItemSource.deleteMany({ where: { orderItemId: item.id } });
    expect((await confirmLatest(orderContext)).status).toBe(200);
  });

  it('requires a size on manual add, edit and confirmation and separates merchant menu groups', async () => {
    const { planId, context, menuId } = await newPlan();
    const first = await post(context, owner, 'Cho mình 1 Mì bò');
    await enableConsent();
    await db.menu.update({ where: { id: menuId }, data: { merchantName: 'Quán A' } });
    const another = await db.menu.create({
      data: {
        planId,
        uploadedByMemberId: buyerMemberId,
        merchantName: 'Quán B',
        sourceType: 'TEXT',
        processingStatus: 'READY',
        items: {
          create: {
            name: 'Trà sữa',
            basePrice: 30000n,
            options: { create: { name: 'Vừa', optionType: 'SIZE', additionalPrice: 5000n } },
          },
        },
      },
      include: { items: { include: { options: true } } },
    });
    mockInference([first]);
    const { order } = await (await generate(request('POST', owner, {}), context)).json();
    const item = another.items[0];
    const fields = { memberId: buyerMemberId, menuItemId: item.id, quantity: 1, optionIds: [] };
    await expect(addItem(owner, planId, order.id, fields)).rejects.toMatchObject({
      code: 'order_size_required',
    });
    // Active sizes are required; disabled historical sizes are not active choices.
    await db.menuItemOption.update({ where: { id: item.options[0].id }, data: { isAvailable: false } });
    const fixed = await addItem(owner, planId, order.id, fields);
    const fixedLine = fixed.items.find((entry) => entry.menuItemId === item.id)!;
    expect(fixedLine.unitPrice).toBe('30000');
    await deleteItem(owner, planId, order.id, fixedLine.id);
    await db.menuItemOption.update({ where: { id: item.options[0].id }, data: { isAvailable: true } });
    const edited = await addItem(owner, planId, order.id, { ...fields, optionIds: [item.options[0].id] });
    const line = edited.items.find((entry) => entry.menuItemId === item.id)!;
    await expect(updateItem(owner, planId, order.id, line.id, { optionIds: [] })).rejects.toMatchObject({
      code: 'order_size_required',
    });
    await expect(
      updateItem(owner, planId, order.id, order.items[0].id, { menuItemId: item.id }),
    ).rejects.toMatchObject({ code: 'order_size_required' });
    await db.orderItem.update({ where: { id: line.id }, data: { selectedOptions: [], unitPrice: 30000n } });
    const orderContext = { params: Promise.resolve({ planId, orderId: order.id }) };
    const invalid = await confirmLatest(orderContext);
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: { code: 'order_size_required' } });
    await updateItem(owner, planId, order.id, line.id, { optionIds: [item.options[0].id] });
    expect((await confirmLatest(orderContext)).status).toBe(200);
    const merchant = await merchantView(member, planId, order.id);
    expect(merchant.subtotal).toBe('80000');
    expect(merchant.menuGroups).toHaveLength(2);
    expect(merchant.menuGroups).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          menuId,
          merchantName: 'Quán A',
          subtotal: '45000',
          lines: [expect.objectContaining({ itemName: 'Mì bò' })],
        }),
        expect.objectContaining({
          menuId: another.id,
          merchantName: 'Quán B',
          subtotal: '35000',
          lines: [expect.objectContaining({ itemName: 'Trà sữa' })],
        }),
      ]),
    );
  });

  it('regenerates immediately after a menu mutation invalidates a draft, but blocks real concurrent inference', async () => {
    const { planId, context, menuId } = await newPlan();
    const first = await post(context, owner, 'Cho mình 1 Mì bò');
    await enableConsent();
    mockInference([first]);
    const { order } = await (await generate(request('POST', owner, {}), context)).json();
    const item = await db.menuItem.findFirstOrThrow({ where: { menuId, name: 'Mì bò' } });
    await updateMenuItem(owner, planId, menuId, item.id, { options: [] });
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({
      processingStatus: 'PENDING',
    });
    const detail = await (await getPlan(request('GET', owner), context)).json();
    expect(detail).toMatchObject({ stage: 'ORDERING', orderProcessingStatus: 'PENDING' });
    const orderContext = { params: Promise.resolve({ planId, orderId: order.id }) };
    await expect(
      updateItem(owner, planId, order.id, order.items[0].id, { quantity: 2 }),
    ).rejects.toMatchObject({ status: 409 });
    mockInference([first], async () => {
      const during = await regenerate(request('POST', owner, {}), orderContext);
      expect(during.status).toBe(409);
    });
    const response = await regenerate(request('POST', owner, {}), orderContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      order: { version: 2, processingStatus: 'READY', subtotal: '45000' },
    });
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({
      processingStatus: 'PENDING',
    });
  });

  it('allows a fixed-price menu after removing historical sizes without rewriting confirmed snapshots', async () => {
    const { planId, context, menuId } = await newPlan();
    const first = await post(context, owner, 'Cho mình 1 Mì bò');
    await enableConsent();
    mockInference([first]);
    const { order } = await (await generate(request('POST', owner, {}), context)).json();
    const tea = await db.menuItem.findFirstOrThrow({ where: { menuId, name: 'Trà' } });
    const sized = await updateMenuItem(owner, planId, menuId, tea.id, {
      options: [{ optionType: 'SIZE', name: 'Vừa', additionalPrice: 5000 }],
    });
    // Adding an available option changes the catalog but not the existing unrelated line.
    const current = await addItem(owner, planId, order.id, {
      memberId: buyerMemberId,
      menuItemId: tea.id,
      quantity: 1,
      optionIds: [sized.options[0].id],
    });
    const teaLine = current.items.find((line) => line.menuItemId === tea.id)!;
    const ctx = { params: Promise.resolve({ planId, orderId: order.id }) };
    expect((await confirmLatest(ctx)).status).toBe(200);
    const snapshot = await db.orderItem.findUniqueOrThrow({ where: { id: teaLine.id } });
    await updateMenuItem(owner, planId, menuId, tea.id, { basePrice: 30000, options: [] });
    expect(await db.menuItemOption.findUniqueOrThrow({ where: { id: sized.options[0].id } })).toMatchObject({
      isAvailable: false,
    });
    expect(await db.orderItem.findUniqueOrThrow({ where: { id: teaLine.id } })).toEqual(snapshot);
    expect((await getOrder(member, planId, order.id)).subtotal).toBe('85000');
    const second = await post(context, owner, 'Cho mình 1 Trà');
    mockInference([first, second]);
    const response = await regenerate(request('POST', owner, {}), ctx);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ order: { subtotal: '75000', ambiguities: [] } });
    expect(await db.orderItem.findUniqueOrThrow({ where: { id: teaLine.id } })).toEqual(snapshot);
  });

  it('deduplicates manual add retries, rejects a changed payload and does not re-add deleted lines', async () => {
    const { planId, context, menuId } = await newPlan();
    const first = await post(context, owner, 'Cho mình 1 Mì bò');
    await enableConsent();
    mockInference([first]);
    const { order } = await (await generate(request('POST', owner, {}), context)).json();
    const tea = await db.menuItem.findFirstOrThrow({ where: { menuId, name: 'Trà' } });
    const fields = {
      clientRequestId: randomUUID(),
      memberId: buyerMemberId,
      menuItemId: tea.id,
      quantity: 1,
      optionIds: [],
    };
    const added = await addItem(owner, planId, order.id, fields);
    const retry = await addItem(owner, planId, order.id, fields);
    expect(retry).toEqual(added);
    expect(await db.orderItem.count({ where: { orderId: order.id } })).toBe(2);
    await expect(addItem(owner, planId, order.id, { ...fields, quantity: 2 })).rejects.toMatchObject({
      code: 'idempotency_conflict',
    });
    await expect(addItem(member, planId, order.id, fields)).rejects.toMatchObject({ code: 'buyer_required' });
    const separate = await addItem(owner, planId, order.id, { ...fields, clientRequestId: randomUUID() });
    expect(separate.items).toHaveLength(3);
    const addedLine = added.items.find((line) => line.menuItemId === tea.id)!;
    await deleteItem(owner, planId, order.id, addedLine.id);
    expect((await addItem(owner, planId, order.id, fields)).items).toHaveLength(2);
    expect(await db.orderItemAddRequest.count({ where: { orderId: order.id } })).toBe(2);
    const concurrent = { ...fields, clientRequestId: randomUUID() };
    await Promise.allSettled([
      addItem(owner, planId, order.id, concurrent),
      addItem(owner, planId, order.id, concurrent),
    ]);
    expect((await addItem(owner, planId, order.id, concurrent)).items).toHaveLength(3);
  });

  it('blocks newer PENDING versions while permitting regeneration and failed-attempt recovery', async () => {
    const { planId, context, menuId } = await newPlan();
    const first = await post(context, owner, 'Cho mình 1 Mì bò');
    await enableConsent();
    mockInference([first]);
    const { order: old } = await (await generate(request('POST', owner, {}), context)).json();
    const newer = await db.order.create({
      data: { planId, version: 2, processingStatus: 'PENDING', orderMenus: { create: { menuId } } },
    });
    const ctx = { params: Promise.resolve({ planId, orderId: old.id }) };
    await expect(updateItem(owner, planId, old.id, old.items[0].id, { quantity: 2 })).rejects.toMatchObject({
      code: 'stale_order_version',
    });
    const stale = await confirmLatest(ctx);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: { code: 'stale_order_version' } });
    expect(await (await getPlan(request('GET', owner), context)).json()).toMatchObject({
      orderId: newer.id,
      orderProcessingStatus: 'PENDING',
      orderNeedsRegeneration: true,
    });
    mockInference([first]);
    expect(
      (
        await regenerate(request('POST', owner, {}), {
          params: Promise.resolve({ planId, orderId: newer.id }),
        })
      ).status,
    ).toBe(200);
  });

  it('allows replacing active sizes referenced by current and historical drafts without rewriting snapshots', async () => {
    const { planId, context, menuId } = await newPlan();
    const first = await post(context, owner, 'Cho mình 1 Mì bò');
    await enableConsent();
    const tea = await db.menuItem.findFirstOrThrow({ where: { menuId, name: 'Trà' } });
    const sized = await updateMenuItem(owner, planId, menuId, tea.id, {
      options: [{ optionType: 'SIZE', name: 'Vừa', additionalPrice: 5000 }],
    });
    mockInference([first]);
    const { order: old } = await (await generate(request('POST', owner, {}), context)).json();
    const fields = {
      memberId: buyerMemberId,
      menuItemId: tea.id,
      quantity: 1,
      optionIds: [sized.options[0].id],
    };
    const a = await addItem(owner, planId, old.id, fields);
    mockInference([first]);
    const { order: next } = await (
      await regenerate(request('POST', owner, {}), { params: Promise.resolve({ planId, orderId: old.id }) })
    ).json();
    const b = await addItem(owner, planId, next.id, fields);
    const ids = [
      a.items.find((line) => line.menuItemId === tea.id)!.id,
      b.items.find((line) => line.menuItemId === tea.id)!.id,
    ];
    const before = await db.orderItem.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } });
    await updateMenuItem(owner, planId, menuId, tea.id, { options: [], basePrice: 30000 });
    expect(await db.orderItem.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } })).toEqual(
      before,
    );
    expect(await db.menuItemOption.findUniqueOrThrow({ where: { id: sized.options[0].id } })).toMatchObject({
      isAvailable: false,
    });
    expect(
      await db.order.findMany({
        where: { id: { in: [old.id, next.id] } },
        select: { processingStatus: true },
      }),
    ).toEqual([{ processingStatus: 'PENDING' }, { processingStatus: 'PENDING' }]);
    mockInference([first]);
    expect(
      (
        await regenerate(request('POST', owner, {}), {
          params: Promise.resolve({ planId, orderId: next.id }),
        })
      ).status,
    ).toBe(200);
  });

  it('links incorrect compound lines and recovers a verified missing replacement atomically', async () => {
    const { planId, context, menuId } = await newPlan();
    const tea = await db.menuItem.findFirstOrThrow({ where: { menuId, name: 'Trà' } });
    const noodle = await db.menuItem.findFirstOrThrow({ where: { menuId, name: 'Mì bò' } });
    const cacao = await db.menuItem.create({ data: { menuId, name: 'Cacao', basePrice: 40000n } });
    const first = await post(context, owner, 'Cho mình 2 trà và 1 mì bò');
    await enableConsent();
    const line = (menuItemId: string): Output['lines'][number] => ({
      memberId: buyerMemberId,
      menuItemId,
      quantity: 1,
      optionIds: [],
      note: null,
      isChanged: false,
      sources: [{ messageId: first, sourceType: 'REQUEST' }],
    });
    const propose = (output: Output, ids: string[]) => {
      send.mockReset();
      send.mockResolvedValueOnce(toolReply('build_order', output)).mockResolvedValueOnce(
        toolReply('review_order', {
          ...output,
          coverage: ids.map((messageId) => ({
            messageId,
            disposition: 'REPRESENTED',
            relatedMessageId: null,
          })),
        }),
      );
    };
    propose({ lines: [line(tea.id), line(noodle.id)], needsChoice: [] }, [first]);
    const { order } = await (await generate(request('POST', owner, {}), context)).json();
    const target = order.items.find((entry: { menuItemId: string }) => entry.menuItemId === tea.id);
    const ambiguity = order.ambiguities[0];
    expect(ambiguity).toMatchObject({ orderItemId: target.id, requestDetails: { repairMode: 'UPDATE' } });
    const fields = { menuItemId: tea.id, quantity: 2, optionIds: [] };
    await expect(
      resolveAmbiguity(owner, planId, order.id, ambiguity.id, { action: 'ADD', ...fields }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      resolveAmbiguity(owner, planId, order.id, ambiguity.id, {
        action: 'UPDATE',
        targetOrderItemId: order.items.find((entry: { menuItemId: string }) => entry.menuItemId === noodle.id)
          .id,
        ...fields,
      }),
    ).rejects.toMatchObject({ status: 400 });
    const corrected = await resolveAmbiguity(owner, planId, order.id, ambiguity.id, {
      action: 'UPDATE',
      targetOrderItemId: target.id,
      ...fields,
    });
    expect(corrected.items).toHaveLength(2);
    expect(corrected.subtotal).toBe('115000');
    const second = await post(context, owner, 'Đổi trà sang cacao');
    propose({ lines: [line(noodle.id)], needsChoice: [] }, [first, second]);
    const response = await regenerate(request('POST', owner, {}), {
      params: Promise.resolve({ planId, orderId: order.id }),
    });
    expect(response.status).toBe(200);
    const { order: recovered } = await response.json();
    const choice = recovered.ambiguities.find(
      (entry: { sourceMessageId: string }) => entry.sourceMessageId === second,
    );
    expect(choice).toMatchObject({
      orderItemId: null,
      requestDetails: { repairMode: 'RECOVER', originalMessageId: first },
    });
    const result = await resolveAmbiguity(owner, planId, recovered.id, choice.id, {
      action: 'ADD',
      menuItemId: cacao.id,
      quantity: 2,
      optionIds: [],
    });
    expect(result.items).toHaveLength(2);
    expect(result.subtotal).toBe('125000');
    expect(result.items.find((entry) => entry.menuItemId === cacao.id)?.sources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ messageId: first, sourceType: 'REQUEST' }),
        expect.objectContaining({ messageId: second, sourceType: 'CHANGE' }),
      ]),
    );
    await expect(
      resolveAmbiguity(owner, planId, recovered.id, choice.id, {
        action: 'ADD',
        menuItemId: cacao.id,
        quantity: 2,
        optionIds: [],
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await confirmLatest({ params: Promise.resolve({ planId, orderId: recovered.id }) })).status).toBe(
      200,
    );
  });

  it('rejects a stale viewed revision after manual edits and menu repricing, then confirms refreshed content', async () => {
    const { planId, context, menuId } = await newPlan();
    const first = await post(context, owner, 'Cho mình 1 Mì bò');
    await enableConsent();
    mockInference([first]);
    const { order } = await (await generate(request('POST', owner, {}), context)).json();
    const ctx = { params: Promise.resolve({ planId, orderId: order.id }) };
    const missing = await confirm(request('POST', owner), ctx);
    expect(await missing.json()).toMatchObject({ error: { code: 'order_revision_conflict' } });
    const edited = await updateItem(owner, planId, order.id, order.items[0].id, { quantity: 2 });
    expect(edited.revision).not.toBe(order.revision);
    const stale = await confirm(request('POST', owner, { expectedRevision: order.revision }), ctx);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: { code: 'order_revision_conflict' } });
    await updateMenuItem(owner, planId, menuId, order.items[0].menuItemId, { basePrice: 50000 });
    const stalePrice = await confirm(request('POST', owner, { expectedRevision: edited.revision }), ctx);
    expect(stalePrice.status).toBe(409);
    expect(await stalePrice.json()).toMatchObject({ error: { code: 'order_revision_conflict' } });
    const latest = await getOrder(owner, planId, order.id);
    expect(latest.subtotal).toBe('100000');
    expect(latest.revision).not.toBe(edited.revision);
    const confirmation = await confirm(request('POST', owner, { expectedRevision: latest.revision }), ctx);
    expect(confirmation.status).toBe(200);
    expect((await merchantView(member, planId, order.id)).subtotal).toBe('100000');
  });

  it('rejects NON_ORDER cancellation coverage and preserves an independent reorder', async () => {
    const { planId, context, menuId } = await newPlan();
    const item = await db.menuItem.findFirstOrThrow({ where: { menuId, name: 'Trà' } });
    const first = await post(context, owner, 'Cho mình 1 Trà');
    const cancel = await post(context, owner, 'Bỏ trà');
    const reorder = await post(context, owner, 'Cho mình thêm 1 Trà');
    await enableConsent();
    const line = (messageId: string): Output['lines'][number] => ({
      memberId: buyerMemberId,
      menuItemId: item.id,
      quantity: 1,
      optionIds: [],
      isChanged: false,
      sources: [{ messageId, sourceType: 'REQUEST' }],
    });
    const output = { lines: [line(first), line(reorder)], needsChoice: [] };
    send.mockResolvedValueOnce(toolReply('build_order', output)).mockResolvedValueOnce(
      toolReply('review_order', {
        ...output,
        coverage: [
          { messageId: first, disposition: 'REPRESENTED', relatedMessageId: null },
          { messageId: cancel, disposition: 'NON_ORDER', relatedMessageId: null },
          { messageId: reorder, disposition: 'REPRESENTED', relatedMessageId: null },
        ],
      }),
    );
    const response = await generate(request('POST', owner, {}), context);
    expect(response.status).toBe(200);
    const { order } = await response.json();
    expect(order.items).toHaveLength(1);
    expect(order.items[0].sourceMessageIds).toEqual([reorder]);
    expect(order.subtotal).toBe('35000');
    expect(order.ambiguities).toEqual([]);
    await post(context, owner, 'Cho mình thêm 1 Mì bò');
    expect(await (await getPlan(request('GET', owner), context)).json()).toMatchObject({
      orderNeedsRegeneration: true,
    });
    expect((await confirmLatest({ params: Promise.resolve({ planId, orderId: order.id }) })).status).toBe(
      409,
    );
  });

  it('excludes the obsolete original item after replacement cancellation and preserves an independent reorder', async () => {
    const { planId, context, menuId } = await newPlan();
    const tea = await db.menuItem.findFirstOrThrow({ where: { menuId, name: 'Trà' } });
    const noodle = await db.menuItem.findFirstOrThrow({ where: { menuId, name: 'Mì bò' } });
    await db.menuItem.create({ data: { menuId, name: 'Cà phê', basePrice: 40000n } });
    const first = await post(context, owner, 'Cho mình 1 trà và 1 mì bò');
    const change = await post(context, owner, 'Đổi trà sang cà phê');
    const cancel = await post(context, owner, 'Bỏ cà phê');
    const reorder = await post(context, owner, 'Cho mình thêm 1 trà');
    await enableConsent();
    const line = (menuItemId: string, messageId: string): Output['lines'][number] => ({
      memberId: buyerMemberId,
      menuItemId,
      quantity: 1,
      optionIds: [],
      isChanged: false,
      sources: [{ messageId, sourceType: 'REQUEST' }],
    });
    const output = {
      lines: [line(tea.id, first), line(noodle.id, first), line(tea.id, reorder)],
      needsChoice: [],
    };
    send.mockResolvedValueOnce(toolReply('build_order', output)).mockResolvedValueOnce(
      toolReply('review_order', {
        ...output,
        coverage: [
          { messageId: first, disposition: 'REPRESENTED', relatedMessageId: null },
          { messageId: change, disposition: 'CANCEL_OR_UPDATE', relatedMessageId: first },
          { messageId: cancel, disposition: 'CANCEL_OR_UPDATE', relatedMessageId: change },
          { messageId: reorder, disposition: 'REPRESENTED', relatedMessageId: null },
        ],
      }),
    );
    const response = await generate(request('POST', owner, {}), context);
    expect(response.status).toBe(200);
    const { order } = await response.json();
    expect(order.items).toHaveLength(2);
    expect(
      order.items.find((entry: { menuItemId: string }) => entry.menuItemId === tea.id).sourceMessageIds,
    ).toEqual([reorder]);
    expect(order.subtotal).toBe('80000');
    expect(order.ambiguities).toEqual([]);
    expect(send).toHaveBeenCalledTimes(2);
    expect((await confirmLatest({ params: Promise.resolve({ planId, orderId: order.id }) })).status).toBe(
      200,
    );
  });

  it.each([
    ['Cho mình 10 ly trà', '350000', 10],
    ['Cho mình 10 trà', '350000', 10],
    ['Cho mình 2 phần bánh', '40000', 2],
  ] as const)(
    'recovers explicit omitted requests despite NON_ORDER coverage: %s',
    async (content, subtotal, quantity) => {
      const { planId, context, menuId } = await newPlan();
      await db.menuItem.create({ data: { menuId, name: 'Bánh', basePrice: 20000n } });
      const first = await post(context, owner, content);
      await enableConsent();
      const output = { lines: [], needsChoice: [] };
      send.mockResolvedValueOnce(toolReply('build_order', output)).mockResolvedValueOnce(
        toolReply('review_order', {
          ...output,
          coverage: [{ messageId: first, disposition: 'NON_ORDER', relatedMessageId: null }],
        }),
      );
      const response = await generate(request('POST', owner, {}), context);
      expect(response.status).toBe(200);
      const { order } = await response.json();
      expect(order.items).toMatchObject([{ quantity, sourceMessageIds: [first] }]);
      expect(order.subtotal).toBe(subtotal);
      expect(order.ambiguities).toEqual([]);
      expect(send).toHaveBeenCalledTimes(2);
      expect((await confirmLatest({ params: Promise.resolve({ planId, orderId: order.id }) })).status).toBe(
        200,
      );
    },
  );
});
