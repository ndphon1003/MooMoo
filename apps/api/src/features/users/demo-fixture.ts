import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { db } from '@/lib/db';
import { conflict, HttpError, notFound } from '@/lib/http';
import { hashPassword } from './auth';
import { demoAccounts, demoEnabled } from './demo';

type DemoTx = Pick<
  typeof db,
  | '$queryRaw'
  | '$executeRaw'
  | 'demoFixtureRun'
  | 'user'
  | 'wallet'
  | 'group'
  | 'groupMember'
  | 'groupInvitation'
  | 'plan'
  | 'planMessage'
  | 'menu'
  | 'menuItem'
  | 'order'
  | 'orderItem'
  | 'bill'
  | 'billItem'
  | 'paymentRequest'
  | 'paymentTransaction'
>;

const userIds = demoAccounts.map((account) => account.id);
const owner = demoAccounts[0];
const initialBalance = 500000n;
const legacy = (n: number) => `00000000-0000-4000-8000-000000000c0${n}`;
const scopeError = () => conflict('Demo fixture scope is not isolated', 'demo_scope');

function requireDemoConfig() {
  if (!demoEnabled()) throw notFound('Demo mode is disabled');
  const name = process.env.DEMO_DATABASE_NAME;
  if (!name || !/^moomoo_demo(?:_[a-z0-9]+)*$/.test(name)) {
    throw new HttpError(503, 'demo_configuration', 'Dedicated demo database is not configured');
  }
  return name;
}

function authorizeReset(presented: string | null) {
  if (!demoEnabled() || process.env.DEMO_RESET_ENABLED !== 'true') throw notFound('Demo reset is disabled');
  requireDemoConfig();
  const expected = process.env.DEMO_RESET_TOKEN;
  if (
    !expected ||
    !/^[a-f0-9]{64}$/i.test(expected) ||
    expected === process.env.JWT_SECRET ||
    expected === process.env.DEMO_PASSWORD
  ) {
    throw new HttpError(503, 'demo_configuration', 'Demo reset credential is not configured');
  }
  const digest = (value: string) => createHash('sha256').update(value).digest();
  if (
    !presented ||
    !/^[a-f0-9]{64}$/i.test(presented) ||
    !timingSafeEqual(digest(presented), digest(expected))
  ) {
    throw new HttpError(403, 'forbidden', 'Demo administrator credential required');
  }
}

async function lockDemoDatabase(tx: DemoTx) {
  const expected = requireDemoConfig();
  const [actual] = await tx.$queryRaw<{ name: string }[]>`SELECT current_database()::text AS name`;
  if (actual?.name !== expected) {
    throw new HttpError(503, 'demo_configuration', 'Connected database is not the configured demo database');
  }
  // Dedicated demo DB only. Serialize seed/reset and stop concurrent writes to identity and payment scope
  // while validating and updating it. No request values are interpolated into SQL.
  await tx.$executeRaw`LOCK TABLE "demo_fixture_runs", "users", "wallets", "groups", "group_members",
    "group_invitations", "plans", "menus", "orders", "order_menus", "bills", "payment_requests",
    "payment_transactions" IN SHARE ROW EXCLUSIVE MODE`;
}

async function registerLegacyFixture(tx: DemoTx) {
  const runs = await tx.demoFixtureRun.findMany();
  if (runs.length) return runs;
  const group = await tx.group.findUnique({ where: { id: legacy(1) } });
  if (!group) return runs;

  // Only adopt the exact graph created by the original seed. Do not trust name/description alone.
  const [members, plan, menu, order, bill] = await Promise.all([
    tx.groupMember.findMany({ where: { groupId: group.id }, select: { id: true, userId: true } }),
    tx.plan.findUnique({ where: { id: legacy(2) } }),
    tx.menu.findUnique({ where: { id: legacy(3) } }),
    tx.order.findUnique({ where: { id: legacy(4) }, include: { orderMenus: true } }),
    tx.bill.findUnique({ where: { id: legacy(5) } }),
  ]);
  if (
    group.createdById !== owner.id ||
    members.length !== userIds.length ||
    !userIds.every((id) => members.some((member) => member.userId === id)) ||
    !plan ||
    !menu ||
    !order ||
    !bill ||
    plan.groupId !== group.id ||
    menu.planId !== plan.id ||
    order.planId !== plan.id ||
    !order.orderMenus.some((link) => link.menuId === menu.id) ||
    bill.planId !== plan.id ||
    bill.orderId !== order.id ||
    ![plan.createdByMemberId, plan.buyerMemberId, menu.uploadedByMemberId, bill.paidByMemberId].every((id) =>
      members.some((member) => member.id === id),
    )
  ) {
    throw scopeError();
  }
  return [await tx.demoFixtureRun.create({ data: { groupId: group.id, activeSlot: 1 } })];
}

async function inspectScope(tx: DemoTx) {
  const runs = await registerLegacyFixture(tx);
  const groupIds = runs.map((run) => run.groupId);
  const current = runs.find((run) => run.activeSlot === 1);
  if (runs.length && !current) throw scopeError();

  const users = await tx.user.findMany({
    where: {
      OR: [{ id: { in: userIds } }, { phoneNumber: { in: demoAccounts.map((a) => a.phoneNumber) } }],
    },
    select: { id: true, phoneNumber: true },
  });
  const unexpectedUser = users.some(
    (user) => !demoAccounts.some((a) => a.id === user.id && a.phoneNumber === user.phoneNumber),
  );
  if (unexpectedUser) throw scopeError();
  const unsafeMembership = await tx.groupMember.findFirst({
    where: {
      OR: [
        { userId: { in: userIds }, groupId: { notIn: groupIds } },
        { userId: { notIn: userIds }, groupId: { in: groupIds } },
        { status: 'ACTIVE', groupId: { in: runs.filter((run) => run.archivedAt).map((run) => run.groupId) } },
      ],
    },
    select: { id: true },
  });
  const unsafeGroup = await tx.group.findFirst({
    where: {
      OR: [
        { createdById: { in: userIds }, id: { notIn: groupIds } },
        { createdById: { not: owner.id }, id: { in: groupIds } },
      ],
    },
    select: { id: true },
  });
  if (unsafeMembership || unsafeGroup) throw scopeError();

  // Reject malformed cross-fixture payments even though ordinary writes should already enforce membership.
  const members = await tx.groupMember.findMany({
    where: { groupId: { in: groupIds } },
    select: { id: true, groupId: true },
  });
  const memberIds = members.map((member) => member.id);
  const paymentScope = {
    OR: [
      {
        groupId: { notIn: groupIds },
        OR: [{ payerMemberId: { in: memberIds } }, { receiverMemberId: { in: memberIds } }],
      },
      {
        groupId: { in: groupIds },
        OR: [{ payerMemberId: { notIn: memberIds } }, { receiverMemberId: { notIn: memberIds } }],
      },
    ],
  };
  if (
    (await tx.paymentRequest.findFirst({ where: paymentScope, select: { id: true } })) ||
    (await tx.paymentTransaction.findFirst({ where: paymentScope, select: { id: true } }))
  ) {
    throw scopeError();
  }
  return { users, current, groupIds };
}

async function createFixture(tx: DemoTx, first: boolean) {
  const id = (n: number) => (first ? legacy(n) : randomUUID());
  const groupId = id(1);
  const planId = id(2);
  const menuId = id(3);
  const orderId = id(4);
  const billId = id(5);
  await tx.group.create({ data: { id: groupId, name: 'Demo Sasin', createdById: owner.id } });
  const members = [];
  for (const account of demoAccounts) {
    members.push(
      await tx.groupMember.create({
        data: { groupId, userId: account.id, role: account.id === owner.id ? 'OWNER' : 'MEMBER' },
      }),
    );
  }
  const buyer = members[0].id;
  const sender = members[1].id;
  await tx.plan.create({
    data: { id: planId, groupId, title: 'Mì cay Sasin', createdByMemberId: buyer, buyerMemberId: buyer },
  });
  await tx.planMessage.create({
    data: { id: id(6), planId, senderMemberId: sender, content: 'Cho mình một mì cay bò nhé!' },
  });
  await tx.menu.create({
    data: {
      id: menuId,
      planId,
      uploadedByMemberId: buyer,
      merchantName: 'Sasin (demo)',
      sourceType: 'SAMPLE',
      processingStatus: 'READY',
    },
  });
  const menuItem = await tx.menuItem.create({
    data: { id: id(7), menuId, name: 'Mì cay bò', basePrice: 45000n },
  });
  await tx.order.create({
    data: {
      id: orderId,
      planId,
      version: 1,
      status: 'CONFIRMED',
      processingStatus: 'READY',
      confirmedByMemberId: buyer,
      confirmedAt: new Date(),
      orderMenus: { create: { menuId } },
    },
  });
  await tx.orderItem.create({
    data: {
      id: id(8),
      orderId,
      memberId: sender,
      menuItemId: menuItem.id,
      itemName: menuItem.name,
      quantity: 1,
      unitPrice: 45000n,
    },
  });
  await tx.bill.create({
    data: {
      id: billId,
      planId,
      orderId,
      paidByMemberId: buyer,
      sourceType: 'SAMPLE',
      merchantName: 'Sasin (demo)',
      processingStatus: 'READY',
      subtotal: 45000n,
      totalAmount: 45000n,
    },
  });
  await tx.billItem.create({
    data: { id: id(9), billId, itemName: menuItem.name, quantity: 1, unitPrice: 45000n, totalAmount: 45000n },
  });
  await tx.demoFixtureRun.create({ data: { groupId, activeSlot: 1 } });
  return { groupId, planId };
}

export async function seedDemo(password: string | undefined) {
  requireDemoConfig();
  const resetToken = process.env.DEMO_RESET_TOKEN;
  if (!password || password.length < 12 || password.length > 128 || password === resetToken) {
    throw new HttpError(503, 'demo_configuration', 'Demo login password is not configured');
  }
  const hashes = await Promise.all(demoAccounts.map(() => hashPassword(password)));
  return db.$transaction(
    async (tx) => {
      await lockDemoDatabase(tx);
      const { users, current } = await inspectScope(tx);
      // A registered fixture must already have all of its accounts.
      if (current && users.length !== userIds.length) throw scopeError();
      for (const [index, account] of demoAccounts.entries()) {
        const passwordHash = hashes[index];
        if (users.some((user) => user.id === account.id)) {
          await tx.user.update({ where: { id: account.id }, data: { passwordHash } });
        } else {
          await tx.user.create({ data: { ...account, passwordHash } });
          await tx.wallet.update({ where: { userId: account.id }, data: { balance: initialBalance } });
        }
      }
      return current ? { groupId: current.groupId } : createFixture(tx, true);
    },
    { timeout: 20000 },
  );
}

export async function resetDemo(adminCredential: string | null) {
  authorizeReset(adminCredential);
  return db.$transaction(
    async (tx) => {
      await lockDemoDatabase(tx);
      const { users, current, groupIds } = await inspectScope(tx);
      if (!current || users.length !== userIds.length) {
        throw conflict('Seed demo accounts first', 'demo_not_seeded');
      }
      const groupId = current.groupId;
      // Never reset simulated balances while an existing payment is processing.
      if (
        (await tx.paymentRequest.findFirst({
          where: { groupId: { in: groupIds }, status: 'PROCESSING' },
          select: { id: true },
        })) ||
        (await tx.paymentTransaction.findFirst({
          where: { groupId: { in: groupIds }, status: 'PENDING' },
          select: { id: true },
        }))
      ) {
        throw conflict('Demo payment is still processing', 'demo_payment_busy');
      }
      const now = new Date();
      // Archive rather than delete. Old orders, bills, splits, transactions and settlements remain unchanged.
      await tx.groupInvitation.updateMany({ where: { groupId, revokedAt: null }, data: { revokedAt: now } });
      await tx.paymentRequest.updateMany({
        where: { groupId, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
      await tx.plan.updateMany({ where: { groupId, status: 'ACTIVE' }, data: { status: 'CANCELLED' } });
      await tx.groupMember.updateMany({
        where: { groupId, status: 'ACTIVE' },
        data: { status: 'LEFT', leftAt: now },
      });
      await tx.demoFixtureRun.update({ where: { groupId }, data: { activeSlot: null, archivedAt: now } });

      for (const account of demoAccounts) {
        // Only synthetic, dedicated accounts may be restored; passwords and user IDs remain stable.
        await tx.user.update({
          where: { id: account.id },
          data: {
            displayName: account.displayName,
            avatarKey: null,
            email: null,
            bio: null,
            dateOfBirth: null,
          },
        });
        const wallet = await tx.wallet.findUnique({ where: { userId: account.id } });
        if (!wallet || wallet.mode !== 'SIMULATED' || wallet.phoneNumber !== account.phoneNumber) {
          throw scopeError();
        }
        // Administrative test fixture funding, not a real transfer or settlement.
        await tx.wallet.update({
          where: { userId: account.id },
          data: { balance: initialBalance, status: 'ACTIVE' },
        });
      }
      const fresh = await createFixture(tx, false);
      return { ...fresh, archivedGroupId: groupId };
    },
    { timeout: 20000 },
  );
}
