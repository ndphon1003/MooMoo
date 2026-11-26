import { db } from '../src/lib/db';
import { hashPassword } from '../src/features/users/auth';
import { demoAccounts, demoEnabled } from '../src/features/users/demo';

async function main() {
  if (!demoEnabled()) throw new Error('Set DEMO_MODE=true only on an isolated demo database');
  const password = process.env.DEMO_PASSWORD;
  if (!password || password.length < 12 || password.length > 128) {
    throw new Error('Configure DEMO_PASSWORD (12–128 characters)');
  }
  const passwordHash = await hashPassword(password);
  await db.$transaction(async (tx) => {
    for (const account of demoAccounts) {
      const existing = await tx.user.findUnique({ where: { id: account.id } });
      if (existing) {
        if (existing.phoneNumber !== account.phoneNumber) throw new Error('Demo account identity collision');
        await tx.user.update({ where: { id: account.id }, data: { passwordHash } });
        continue;
      }
      await tx.user.create({ data: { ...account, passwordHash } });
      await tx.wallet.update({ where: { userId: account.id }, data: { balance: 500000n } });
    }

    const groupId = '00000000-0000-4000-8000-000000000c01';
    const planId = '00000000-0000-4000-8000-000000000c02';
    const menuId = '00000000-0000-4000-8000-000000000c03';
    const orderId = '00000000-0000-4000-8000-000000000c04';
    const billId = '00000000-0000-4000-8000-000000000c05';
    const owner = demoAccounts[0];
    await tx.group.upsert({
      where: { id: groupId },
      update: {},
      create: { id: groupId, name: 'Demo Sasin', createdById: owner.id },
    });
    const members = [];
    for (const account of demoAccounts) {
      members.push(
        await tx.groupMember.upsert({
          where: { groupId_userId: { groupId, userId: account.id } },
          update: {},
          create: { groupId, userId: account.id, role: account.id === owner.id ? 'OWNER' : 'MEMBER' },
        }),
      );
    }
    const buyer = members[0].id;
    const sender = members[1].id;
    await tx.plan.upsert({
      where: { id: planId },
      update: {},
      create: { id: planId, groupId, title: 'Mì cay Sasin', createdByMemberId: buyer, buyerMemberId: buyer },
    });
    await tx.planMessage.upsert({
      where: { id: '00000000-0000-4000-8000-000000000c06' },
      update: {},
      create: {
        id: '00000000-0000-4000-8000-000000000c06',
        planId,
        senderMemberId: sender,
        content: 'Cho mình một mì cay bò nhé!',
      },
    });
    await tx.menu.upsert({
      where: { id: menuId },
      update: {},
      create: {
        id: menuId,
        planId,
        uploadedByMemberId: buyer,
        merchantName: 'Sasin (demo)',
        sourceType: 'SAMPLE',
        processingStatus: 'READY',
      },
    });
    const menuItem = await tx.menuItem.upsert({
      where: { id: '00000000-0000-4000-8000-000000000c07' },
      update: {},
      create: {
        id: '00000000-0000-4000-8000-000000000c07',
        menuId,
        name: 'Mì cay bò',
        basePrice: 45000n,
      },
    });
    await tx.order.upsert({
      where: { id: orderId },
      update: {},
      create: { id: orderId, planId, menuId, version: 1, processingStatus: 'READY' },
    });
    await tx.orderItem.upsert({
      where: { id: '00000000-0000-4000-8000-000000000c08' },
      update: {},
      create: {
        id: '00000000-0000-4000-8000-000000000c08',
        orderId,
        memberId: sender,
        menuItemId: menuItem.id,
        itemName: menuItem.name,
        quantity: 1,
        unitPrice: 45000n,
      },
    });
    await tx.bill.upsert({
      where: { id: billId },
      update: {},
      create: {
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
    await tx.billItem.upsert({
      where: { id: '00000000-0000-4000-8000-000000000c09' },
      update: {},
      create: {
        id: '00000000-0000-4000-8000-000000000c09',
        billId,
        itemName: menuItem.name,
        quantity: 1,
        unitPrice: 45000n,
        totalAmount: 45000n,
      },
    });
  });
  console.log('Demo accounts and Sasin fixtures are ready.');
}

main()
  .finally(() => db.$disconnect())
  .catch(() => {
    // Prisma errors can include query arguments such as password hashes.
    console.error('Demo seed failed; check the demo configuration and database connection.');
    process.exitCode = 1;
  });
