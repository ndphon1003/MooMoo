import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { getMemberProfile, resolveRecipientWallet, seedDemo } from '@/features/users';
import { POST as register } from '../../app/api/auth/register/route';
import { POST as login } from '../../app/api/auth/login/route';
import { GET as accounts } from '../../app/api/auth/demo-accounts/route';
import { POST as reset } from '../../app/api/auth/demo-reset/route';
import { GET as profile, PATCH as patch } from '../../app/api/users/me/route';
import { GET as wallet } from '../../app/api/users/me/wallet/route';

const enabled = process.env.RUN_USER_DB_TESTS === 'true';
const ownerPhone = '+10000000001';
const senderPhone = '+10000000002';
const password = randomBytes(24).toString('hex');
const admin = randomBytes(32).toString('hex');
let groupId: string;
let ownerId: string;
let senderId: string;
let ownerToken: string;
let senderToken: string;
let ownerMemberId: string;
let senderMemberId: string;
let outsiderId: string;
let outsiderGroupId: string;
let outsiderMemberId: string;

function request(method: string, body?: unknown, token?: string, resetToken?: string) {
  return new Request('http://localhost/api/test', {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(resetToken ? { 'x-demo-reset-token': resetToken } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function json(response: Response, status: number) {
  expect(response.status).toBe(status);
  const raw = await response.text();
  expect(raw).not.toContain(password);
  expect(raw).not.toContain(admin);
  expect(raw).not.toMatch(/"(?:password|passwordHash|password_hash)"\s*:/i);
  return JSON.parse(raw);
}

async function memberIdFor(groupId: string, userId: string) {
  return (await db.groupMember.findUniqueOrThrow({ where: { groupId_userId: { groupId, userId } } })).id;
}

async function userWallet(userId: string) {
  return db.wallet.findUniqueOrThrow({ where: { userId } });
}

async function updateName(token: string, displayName: string, avatarKey: string) {
  return json(await patch(request('PATCH', { displayName, avatarKey }, token)), 200);
}

async function verifyFixture(id: string) {
  const fixture = await db.group.findUniqueOrThrow({
    where: { id },
    include: {
      members: true,
      plans: { include: { messages: true, menus: { include: { items: true } }, orders: true, bills: true } },
    },
  });
  expect(fixture.name).toBe('Demo Sasin');
  expect(fixture.members).toHaveLength(4);
  expect(fixture.members.every((member) => member.status === 'ACTIVE')).toBe(true);
  expect(fixture.plans).toHaveLength(1);
  const plan = fixture.plans[0];
  expect(plan).toMatchObject({ title: 'Mì cay Sasin', status: 'ACTIVE' });
  expect(plan.messages.map((message) => message.content)).toEqual(['Cho mình một mì cay bò nhé!']);
  expect(plan.menus[0].items[0]).toMatchObject({ name: 'Mì cay bò', basePrice: 45000n });
  expect(plan.orders[0]).toMatchObject({ status: 'CONFIRMED', version: 1 });
  expect(plan.bills[0]).toMatchObject({ status: 'DRAFT', totalAmount: 45000n });
  return plan;
}

describe.skipIf(!enabled)('User Management with an isolated PostgreSQL database', () => {
  beforeAll(async () => {
    // Fail before writes, even if the opt-in flag is set with the wrong connection string.
    const name = process.env.DEMO_DATABASE_NAME;
    if (!name || !/^moomoo_demo(?:_[a-z0-9]+)*$/.test(name) || process.env.DEMO_MODE !== 'true') {
      throw new Error('Integration tests require an explicitly named demo database');
    }
    const [actual] = await db.$queryRaw<{ name: string }[]>`SELECT current_database()::text AS name`;
    if (actual?.name !== name) throw new Error('Integration database mismatch');
    if ((await db.user.count()) !== 0 || (await db.group.count()) !== 0) {
      throw new Error('Integration tests require a fresh disposable database');
    }
    vi.stubEnv('JWT_SECRET', randomBytes(32).toString('hex'));
    vi.stubEnv('DEMO_RESET_TOKEN', admin);
    vi.stubEnv('DEMO_RESET_ENABLED', 'true');
    vi.stubEnv('DEMO_PASSWORD', password);
    const seeded = await seedDemo(password);
    groupId = seeded.groupId;
    await verifyFixture(groupId);
    const owner = await json(await login(request('POST', { phoneNumber: ownerPhone, password })), 200);
    const sender = await json(await login(request('POST', { phoneNumber: senderPhone, password })), 200);
    ownerId = owner.user.id;
    senderId = sender.user.id;
    ownerToken = owner.accessToken;
    senderToken = sender.accessToken;
    ownerMemberId = await memberIdFor(groupId, ownerId);
    senderMemberId = await memberIdFor(groupId, senderId);
    const outside = await json(
      await register(
        request('POST', { displayName: 'Outside fixture', phoneNumber: '+84976543210', password }),
      ),
      201,
    );
    outsiderId = outside.user.id;
    const outsideGroup = await db.group.create({
      data: { name: 'Unrelated group', createdById: outsiderId },
    });
    outsiderGroupId = outsideGroup.id;
    outsiderMemberId = (
      await db.groupMember.create({ data: { groupId: outsiderGroupId, userId: outsiderId, role: 'OWNER' } })
    ).id;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await db.$disconnect();
  });

  it('adopts a verified legacy seed without duplicating the fixture', async () => {
    // Simulate a fixture created before migration 010 in this disposable test database.
    await db.demoFixtureRun.delete({ where: { groupId } });
    expect((await seedDemo(password)).groupId).toBe(groupId);
    expect(await db.demoFixtureRun.count()).toBe(1);
    await verifyFixture(groupId);
  });

  it('seeds once, signs in, provisions wallets and protects profiles', async () => {
    const listed = await json(await accounts(), 200);
    expect(listed).toHaveLength(4);
    const ids = listed.map((user: { id: string }) => user.id);
    expect(await db.wallet.count({ where: { userId: { in: ids } } })).toBe(4);
    expect(await json(await wallet(request('GET', undefined, ownerToken)), 200)).toMatchObject({
      balance: '500000',
      mode: 'SIMULATED',
      walletMode: 'simulated',
      currency: 'VND',
    });
    expect(await userWallet(outsiderId)).toMatchObject({ balance: 0n });
    await json(await profile(request('GET')), 401);
    await json(await login(request('POST', { phoneNumber: ownerPhone, password: 'incorrect' })), 401);
    await updateName(senderToken, 'Updated sender', 'initial:X');
    await db.wallet.update({ where: { userId: senderId }, data: { balance: 125000n } });
    expect((await seedDemo(password)).groupId).toBe(groupId);
    expect(await db.demoFixtureRun.count()).toBe(1);
    expect(await userWallet(senderId)).toMatchObject({ balance: 125000n });
    expect(await json(await profile(request('GET', undefined, senderToken)), 200)).toMatchObject({
      displayName: 'Updated sender',
      avatarKey: 'initial:X',
    });
  });

  it('resolves recipients in-group and reads current member profiles', async () => {
    const recipient = await db.$transaction((tx) =>
      resolveRecipientWallet(ownerId, groupId, senderMemberId, tx),
    );
    expect(recipient).toMatchObject({
      memberId: senderMemberId,
      userId: senderId,
      phoneNumber: senderPhone,
      walletMode: 'simulated',
    });
    const plan = await db.plan.findFirstOrThrow({ where: { groupId } });
    const message = await db.planMessage.findFirstOrThrow({ where: { planId: plan.id } });
    const item = await db.orderItem.findFirstOrThrow({ where: { order: { planId: plan.id } } });
    expect(message.senderMemberId).toBe(senderMemberId);
    expect(item.memberId).toBe(senderMemberId);
    const bill = await db.bill.findFirstOrThrow({ where: { planId: plan.id } });
    const billItem = await db.billItem.findFirstOrThrow({ where: { billId: bill.id } });
    const match = await db.billItemMatch.create({
      data: {
        billItemId: billItem.id,
        orderItemId: item.id,
        memberId: senderMemberId,
        matchedQuantity: 1,
        allocatedAmount: 45000n,
      },
    });
    if (!message.senderMemberId) throw new Error('Seed message must have a sender');
    for (const memberId of [message.senderMemberId, item.memberId, match.memberId]) {
      expect(await getMemberProfile(ownerId, groupId, memberId)).toMatchObject({
        displayName: 'Updated sender',
        avatarKey: 'initial:X',
      });
    }
    await updateName(ownerToken, 'Updated buyer', 'initial:B');
    expect(await getMemberProfile(senderId, groupId, bill.paidByMemberId)).toMatchObject({
      displayName: 'Updated buyer',
      avatarKey: 'initial:B',
    });
    await expect(resolveRecipientWallet(ownerId, groupId, outsiderMemberId)).rejects.toMatchObject({
      status: 404,
    });
    await expect(resolveRecipientWallet(outsiderId, groupId, senderMemberId)).rejects.toMatchObject({
      status: 403,
    });
    await db.groupMember.update({
      where: { id: senderMemberId },
      data: { status: 'LEFT', leftAt: new Date() },
    });
    await expect(resolveRecipientWallet(ownerId, groupId, senderMemberId)).rejects.toMatchObject({
      status: 404,
    });
    expect(await getMemberProfile(ownerId, groupId, senderMemberId)).toMatchObject({
      displayName: 'Updated sender',
    });
    await db.groupMember.update({ where: { id: senderMemberId }, data: { status: 'ACTIVE', leftAt: null } });
    await db.wallet.update({ where: { userId: senderId }, data: { status: 'INACTIVE' } });
    await expect(resolveRecipientWallet(ownerId, groupId, senderMemberId)).rejects.toMatchObject({
      code: 'wallet_unavailable',
    });
    await db.wallet.update({ where: { userId: senderId }, data: { status: 'ACTIVE' } });
  });

  it('rejects unauthorized reset, disabled mode and wrong database', async () => {
    await json(await reset(request('POST', undefined, ownerToken)), 403);
    await json(await reset(request('POST', undefined, undefined, 'incorrect')), 403);
    vi.stubEnv('DEMO_RESET_ENABLED', 'false');
    try {
      await json(await reset(request('POST', undefined, undefined, admin)), 404);
    } finally {
      vi.stubEnv('DEMO_RESET_ENABLED', 'true');
    }
    vi.stubEnv('DEMO_MODE', 'false');
    try {
      await json(await reset(request('POST', undefined, undefined, admin)), 404);
    } finally {
      vi.stubEnv('DEMO_MODE', 'true');
    }
    const configured = process.env.DEMO_DATABASE_NAME;
    vi.stubEnv('DEMO_DATABASE_NAME', 'moomoo_demo_wrong');
    try {
      await json(await reset(request('POST', undefined, undefined, admin)), 503);
    } finally {
      vi.stubEnv('DEMO_DATABASE_NAME', configured);
    }
    expect(await db.demoFixtureRun.count()).toBe(1);
  });

  it('resets repeatedly without deleting history or touching unrelated rows', async () => {
    const plan = await db.plan.findFirstOrThrow({ where: { groupId } });
    const bill = await db.bill.findFirstOrThrow({ where: { planId: plan.id } });
    await db.bill.update({
      where: { id: bill.id },
      data: { status: 'CONFIRMED', confirmedByMemberId: ownerMemberId, confirmedAt: new Date() },
    });
    await db.planMessage.create({ data: { planId: plan.id, senderMemberId, content: 'Extra demo chat' } });
    const pending = await db.paymentTransaction.create({
      data: {
        groupId,
        payerMemberId: senderMemberId,
        receiverMemberId: ownerMemberId,
        provider: 'MOCK',
        transactionCode: randomUUID(),
        idempotencyKey: randomUUID(),
        amount: 45000n,
      },
    });
    await json(await reset(request('POST', undefined, undefined, admin)), 409);
    await db.paymentTransaction.update({
      where: { id: pending.id },
      data: { status: 'SUCCESS', paidAt: new Date() },
    });
    const split = await db.billSplit.create({
      data: { billId: bill.id, memberId: senderMemberId, itemAmount: 45000n, finalAmount: 45000n },
    });
    const settlement = await db.paymentSettlement.create({
      data: {
        transactionId: pending.id,
        billSplitId: split.id,
        type: 'PAYMENT',
        amount: 45000n,
        idempotencyKey: randomUUID(),
        createdByMemberId: ownerMemberId,
      },
    });
    await db.wallet.update({ where: { userId: outsiderId }, data: { balance: 987n } });
    const outsiderBefore = await db.user.findUniqueOrThrow({ where: { id: outsiderId } });
    const oldGroup = groupId;
    const first = await json(await reset(request('POST', undefined, undefined, admin)), 200);
    expect(first.archivedGroupId).toBe(oldGroup);
    expect(first.groupId).not.toBe(oldGroup);
    await verifyFixture(first.groupId);
    expect(await db.bill.findUniqueOrThrow({ where: { id: bill.id } })).toMatchObject({
      status: 'CONFIRMED',
    });
    expect(await db.billSplit.findUniqueOrThrow({ where: { id: split.id } })).toEqual(split);
    const retained = await db.paymentSettlement.findUniqueOrThrow({ where: { id: settlement.id } });
    expect(retained).toEqual(settlement);
    expect(await db.paymentTransaction.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({
      status: 'SUCCESS',
      amount: 45000n,
    });
    expect(await db.planMessage.count({ where: { planId: plan.id } })).toBe(2);
    expect(await db.groupMember.count({ where: { groupId: oldGroup, status: 'ACTIVE' } })).toBe(0);
    expect(await userWallet(senderId)).toMatchObject({ balance: 500000n });
    expect(await db.user.findUniqueOrThrow({ where: { id: senderId } })).toMatchObject({
      displayName: 'Vũ',
      avatarKey: null,
    });
    const second = await json(await reset(request('POST', undefined, undefined, admin)), 200);
    expect(second.archivedGroupId).toBe(first.groupId);
    await verifyFixture(second.groupId);
    expect(await db.demoFixtureRun.count({ where: { activeSlot: 1 } })).toBe(1);
    expect(await db.demoFixtureRun.count()).toBe(3);
    expect(await db.user.findUniqueOrThrow({ where: { id: outsiderId } })).toEqual(outsiderBefore);
    expect(await userWallet(outsiderId)).toMatchObject({ balance: 987n });
    expect(await db.group.findUniqueOrThrow({ where: { id: outsiderGroupId } })).toMatchObject({
      name: 'Unrelated group',
    });
    await expect(resolveRecipientWallet(ownerId, oldGroup, senderMemberId)).rejects.toMatchObject({
      status: 403,
    });
    expect((await seedDemo(password)).groupId).toBe(second.groupId);
    groupId = second.groupId;
  });

  it('fails closed when an unrelated user joins the fixture', async () => {
    const member = await db.groupMember.create({ data: { groupId, userId: outsiderId } });
    await json(await reset(request('POST', undefined, undefined, admin)), 409);
    expect(await db.groupMember.findUniqueOrThrow({ where: { id: member.id } })).toEqual(member);
    // The test-only membership has no activity or financial references.
    await db.groupMember.delete({ where: { id: member.id } });
  });

  it('fails closed if a demo account participates outside the registered fixture', async () => {
    await db.groupMember.create({ data: { groupId: outsiderGroupId, userId: ownerId, role: 'MEMBER' } });
    const before = await db.demoFixtureRun.findUniqueOrThrow({ where: { activeSlot: 1 } });
    expect(before.groupId).toBe(groupId);
    await json(await reset(request('POST', undefined, undefined, admin)), 409);
    expect(await db.demoFixtureRun.findUniqueOrThrow({ where: { activeSlot: 1 } })).toEqual(before);
    expect(await db.groupMember.count({ where: { groupId, status: 'ACTIVE' } })).toBe(4);
  });
});
