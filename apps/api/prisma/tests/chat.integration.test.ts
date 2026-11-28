import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { issueToken } from '../../src/features/users/auth';
import { PATCH as changeConsent } from '../../app/api/groups/[groupId]/ai-consent/route';
import { GET as groupMessages, POST as sendGroup } from '../../app/api/groups/[groupId]/messages/route';
import { GET as listPlans, POST as createPlan } from '../../app/api/groups/[groupId]/plans/route';
import { GET as planMessages, POST as sendPlan } from '../../app/api/plans/[planId]/messages/route';
import { GET as getPlan } from '../../app/api/plans/[planId]/route';

const enabled = process.env.RUN_CHAT_DB_TESTS === 'true' || process.env.CI === 'true';
const request = (method: string, userId?: string, body?: unknown, query = '', signal?: AbortSignal) =>
  new Request('http://localhost/api/chat-test' + query, {
    method,
    signal,
    headers: userId ? { authorization: 'Bearer ' + issueToken(userId).accessToken } : {},
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

describe.skipIf(!enabled)('Group and plan chat on disposable PostgreSQL', () => {
  let owner: string;
  let member: string;
  let outsider: string;
  let groupId: string;
  let groupContext: { params: Promise<{ groupId: string }> };
  const planId = randomUUID();
  const planContext = { params: Promise.resolve({ planId }) };
  const createBody = { title: 'Ăn trưa', openingMessage: '  Đặt mì nhé  ', clientRequestId: planId };

  beforeAll(async () => {
    const [database] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (!['moomoo', 'moomoo_demo_chat_dev'].includes(database.name)) {
      throw new Error('Refusing to write chat test data outside a disposable database');
    }
    vi.stubEnv('JWT_SECRET', randomBytes(32).toString('hex'));
    const users = await Promise.all(
      ['Chat owner', 'Chat member', 'Chat outsider'].map((displayName) =>
        db.user.create({
          data: {
            displayName,
            avatarKey: 'C',
            phoneNumber: '+199' + randomInt(1_000_000_000, 10_000_000_000),
            passwordHash: 'test-only',
          },
        }),
      ),
    );
    [owner, member, outsider] = users.map((user) => user.id);
    const group = await db.group.create({
      data: {
        name: 'Chat integration',
        createdById: owner,
        members: { create: [{ role: 'OWNER', userId: owner }, { userId: member }] },
      },
    });
    groupId = group.id;
    groupContext = { params: Promise.resolve({ groupId }) };
    expect((await createPlan(request('POST', owner, createBody), groupContext)).status).toBe(201);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await db.$disconnect();
  });

  it('creates one chat card and a private opening message, and updates the plan stage', async () => {
    const created = await createPlan(request('POST', owner, createBody), groupContext);
    expect(created.status).toBe(201);
    const plan = await created.json();
    expect(plan).toMatchObject({ id: planId, stage: 'NO_MENU' });
    const inGroup = await groupMessages(request('GET', member), groupContext);
    expect(inGroup.headers.get('cache-control')).toBe('private, no-store');
    expect((await inGroup.json()).messages).toEqual([
      expect.objectContaining({ type: 'PLAN', content: 'Ăn trưa', plan: { id: planId, title: 'Ăn trưa' } }),
    ]);
    const inPlan = await planMessages(request('GET', member), planContext);
    expect((await inPlan.json()).messages).toEqual([
      expect.objectContaining({
        type: 'USER',
        content: 'Đặt mì nhé',
        senderName: 'Chat owner',
        senderUserId: owner,
        senderAvatarKey: 'C',
      }),
    ]);
    await db.menu.create({
      data: {
        planId,
        uploadedByMemberId: plan.buyerMemberId,
        sourceType: 'TEXT',
        processingStatus: 'READY',
        items: { create: { name: 'Mì cay', basePrice: 50000n } },
      },
    });
    const list = await listPlans(request('GET', member), groupContext);
    expect((await list.json()).plans).toEqual([expect.objectContaining({ id: planId, stage: 'ORDERING' })]);
  });

  it('polls forward and pages backward with stable cursors and idempotent concurrent sends', async () => {
    const first = (await (await groupMessages(request('GET', member), groupContext)).json()).messages[0];
    const content = 'Cả nhóm đi lúc 12 giờ.';
    const clientMessageId = randomUUID();
    const deliveries = await Promise.all([
      sendGroup(request('POST', owner, { content, clientMessageId }), groupContext),
      sendGroup(request('POST', owner, { content, clientMessageId }), groupContext),
    ]);
    expect(deliveries.map((response) => response.status)).toEqual([201, 201]);
    const page = await (
      await groupMessages(request('GET', member, undefined, '?after=' + first.id), groupContext)
    ).json();
    expect(page.messages).toEqual([expect.objectContaining({ id: clientMessageId, content })]);
    expect(
      (await sendGroup(request('POST', owner, { content: 'Other', clientMessageId }), groupContext)).status,
    ).toBe(409);

    await db.groupMessage.createMany({
      data: Array.from({ length: 45 }, () => ({
        groupId,
        content: 'Earlier',
        createdAt: new Date('2020-01-01'),
      })),
    });
    const latest = await (await groupMessages(request('GET', member), groupContext)).json();
    expect(latest.messages).toHaveLength(40);
    const older = await (
      await groupMessages(request('GET', member, undefined, '?before=' + latest.olderCursor), groupContext)
    ).json();
    expect(older.messages).toHaveLength(7);
    expect(new Set([...older.messages, ...latest.messages].map((message) => message.id)).size).toBe(47);
    const reader = await db.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId: member } },
    });
    expect(reader?.lastReadAt?.toISOString()).toBe(latest.messages.at(-1).createdAt);
  });

  it('rejects cross-thread cursors, unauthenticated requests, and outsider access', async () => {
    const body = { content: 'Mình lấy hai phần' };
    const posted = await sendPlan(request('POST', member, body), planContext);
    expect(posted.status).toBe(201);
    const message = await posted.json();
    expect(
      (await groupMessages(request('GET', member, undefined, '?after=' + message.id), groupContext)).status,
    ).toBe(400);
    expect((await planMessages(request('GET', outsider), planContext)).status).toBe(403);
    expect((await sendGroup(request('POST', outsider, body), groupContext)).status).toBe(403);
    expect((await sendPlan(request('POST', undefined, body), planContext)).status).toBe(401);
    expect((await sendPlan(request('POST', owner, { ...body, type: 'AI' }), planContext)).status).toBe(400);
    await db.plan.update({ where: { id: planId }, data: { status: 'COMPLETED' } });
    expect((await sendPlan(request('POST', member, body), planContext)).status).toBe(409);
    expect((await planMessages(request('GET', owner), planContext)).status).toBe(200);
  });

  it('defaults to no AI access and restricts persisted consent changes to the owner', async () => {
    const detail = async (actor: string) => (await getPlan(request('GET', actor), planContext)).json();
    expect(await detail(member)).toMatchObject({
      aiConsent: false,
      canChangeAiConsent: false,
    });
    expect((await changeConsent(request('PATCH', member, { aiConsent: true }), groupContext)).status).toBe(
      403,
    );
    expect((await changeConsent(request('PATCH', owner, { aiConsent: 'true' }), groupContext)).status).toBe(
      400,
    );
    expect((await changeConsent(request('PATCH', owner, { aiConsent: true }), groupContext)).status).toBe(
      200,
    );
    expect(await detail(owner)).toMatchObject({ aiConsent: true, canChangeAiConsent: true });
    const disabled = await changeConsent(request('PATCH', owner, { aiConsent: false }), groupContext);
    expect(await disabled.json()).toEqual({ aiConsent: false });
    expect(await detail(member)).toMatchObject({ aiConsent: false });
  });

  it('wakes a waiting group request on commit and ignores another conversation', async () => {
    const latest = await (await groupMessages(request('GET', member), groupContext)).json();
    const query = '?wait=1&after=' + latest.messages.at(-1).id;
    const abort = new AbortController();
    let result: Response | undefined;
    const pending = groupMessages(request('GET', member, undefined, query, abort.signal), groupContext).then(
      (response) => {
        result = response;
      },
    );
    try {
      await vi.waitFor(async () => {
        const listeners = await db.$queryRaw<{ pid: number }[]>`
          SELECT pid FROM pg_stat_activity WHERE application_name = 'moomoo-chat' AND query = 'LISTEN moomoo_chat'
        `;
        expect(listeners.length).toBeGreaterThan(0);
      });
      expect(result).toBeUndefined();
      await db.planMessage.create({ data: { planId, type: 'SYSTEM', content: 'Riêng trong plan' } });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(result).toBeUndefined();
      const content = 'Tin mới cho cả nhóm';
      expect((await sendGroup(request('POST', owner, { content }), groupContext)).status).toBe(201);
      await vi.waitFor(() => expect(result).toBeDefined(), { timeout: 2000 });
      expect(await result?.json()).toMatchObject({ live: true, messages: [{ content }] });
    } finally {
      abort.abort();
      await pending;
    }
  });
});
