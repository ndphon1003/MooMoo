import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { HttpError, notFound } from '@/lib/http';
import { getProfile } from '@/features/users';
import { visibleGroup } from './stats';
import { coverageSelect, purchaseCoverage } from '@/lib/purchase-coverage';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Preserve membership history and transfer group duties when possible. */
export async function leaveGroup(userId: string, groupId: string) {
  if (!UUID.test(groupId)) throw notFound('Group not found', 'group_not_found');
  try {
    return await db.$transaction(
      async (tx) => {
        await getProfile(userId, tx);
        const member = await tx.groupMember.findFirst({
          where: { userId, groupId, group: visibleGroup },
        });
        if (!member) throw notFound('Group not found', 'group_not_found');
        if (member.status === 'LEFT') return { left: true as const };
        if (member.status !== 'ACTIVE') throw new HttpError(403, 'forbidden', 'Not an active member');
        const balances = await tx.$queryRawUnsafe<{ receivable_amount: bigint; payable_amount: bigint }[]>(
          'SELECT receivable_amount, payable_amount FROM v_user_balances WHERE group_id = $1::uuid AND member_id = $2::uuid',
          groupId,
          member.id,
        );
        const balance = balances[0];
        if (!balance) throw new HttpError(409, 'balance_unavailable', 'Could not verify group balance');
        if (balance.receivable_amount !== 0n || balance.payable_amount !== 0n) {
          return {
            left: false as const,
            receivable: balance.receivable_amount.toString(),
            payable: balance.payable_amount.toString(),
          };
        }
        const draft = await tx.bill.findFirst({
          where: {
            plan: { groupId },
            status: 'DRAFT',
            OR: [
              { paidByMemberId: member.id },
              { plan: { buyerMemberId: member.id } },
              { items: { some: { matches: { some: { memberId: member.id } } } } },
            ],
          },
          select: { id: true },
        });
        const items = await tx.orderItem.findMany({
          where: {
            order: { status: 'CONFIRMED', plan: { groupId, status: 'ACTIVE', purchasesClosedAt: null } },
            OR: [{ memberId: member.id }, { order: { plan: { buyerMemberId: member.id } } }],
          },
          select: coverageSelect,
        });
        if (draft || items.some((item) => purchaseCoverage([item]).remaining > 0)) {
          throw new HttpError(
            409,
            'pending_purchase_obligations',
            'Resolve pending orders and draft bills first',
          );
        }
        const successor = await tx.groupMember.findFirst({
          where: { groupId, status: 'ACTIVE', id: { not: member.id } },
          orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
          select: { id: true },
        });
        if (successor) {
          if (member.role === 'OWNER') {
            await tx.groupMember.update({ where: { id: successor.id }, data: { role: 'OWNER' } });
          }
          await tx.plan.updateMany({
            where: { groupId, buyerMemberId: member.id, status: 'ACTIVE' },
            data: { buyerMemberId: successor.id },
          });
        }
        await tx.groupMember.update({
          where: { id: member.id },
          data: { status: 'LEFT', leftAt: new Date() },
        });
        return { left: true as const };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
      throw new HttpError(409, 'group_changed', 'Group changed, please try again');
    }
    throw error;
  }
}
