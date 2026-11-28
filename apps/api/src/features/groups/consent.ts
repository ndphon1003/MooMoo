import type { Prisma } from '@prisma/client';
import { requireGroupMember } from '@/features/users';
import { db } from '@/lib/db';
import { HttpError } from '@/lib/http';
import { consentInput, parseGroupInput } from './schema';
import { visibleGroup } from './stats';

export async function updateAiConsent(userId: string, groupId: string, body: Record<string, unknown>) {
  const input = parseGroupInput(consentInput, body, 'Invalid AI consent setting');
  return db.$transaction(async (tx) => {
    const member = await requireGroupMember(userId, groupId, tx);
    const forbidden = new HttpError(
      403,
      'group_owner_required',
      'Only the group owner can change AI consent',
    );
    if (member.role !== 'OWNER') throw forbidden;
    const [group] = await tx.group.updateManyAndReturn({
      where: {
        id: groupId,
        ...visibleGroup,
        members: { some: { id: member.id, role: 'OWNER', status: 'ACTIVE' } },
      },
      data: input,
      select: { aiConsent: true },
    });
    if (!group) throw forbidden;
    return group;
  });
}

// Shared server-side consent contract for consumers of real group or plan chat.
export async function requireAiConsent(tx: Prisma.TransactionClient, groupId: string) {
  const group = await tx.group.findUnique({ where: { id: groupId }, select: { aiConsent: true } });
  if (group?.aiConsent !== true) {
    throw new HttpError(403, 'ai_consent_required', 'AI chat access is not granted');
  }
}
