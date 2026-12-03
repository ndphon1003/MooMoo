import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { HttpError, notFound } from '@/lib/http';
import { getProfile } from '@/features/users';
import { memberSelect, publicMember } from './service';
import { MAX_INITIAL_MEMBERS } from './schema';
import { visibleGroup } from './stats';
import { formatCode, hashCode, newCode, normalizeCode } from './invite-code';

/** An invite works for a week; after that the member copies a new link. */
export const INVITE_TTL_DAYS = 7;
/** The creator plus [MAX_INITIAL_MEMBERS]: the same cap as creating a group. */
export const MAX_MEMBERS = MAX_INITIAL_MEMBERS + 1;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The link people share. It opens a small page on the API that hands over to the app.
 * Base: PUBLIC_APP_URL, else the https address Render gives the service, else the request origin.
 */
export function inviteUrl(origin: string, code: string) {
  const base = (process.env.PUBLIC_APP_URL || process.env.RENDER_EXTERNAL_URL || origin).replace(/\/+$/, '');
  return `${base}/join/${formatCode(code)}`;
}

/**
 * GR-03: any active member creates an invite for their group. Each call makes a new code (only its
 * hash is kept, so an old one can't be shown again); every code works until it expires.
 */
export async function createInvitation(userId: string, groupId: string, origin: string) {
  await getProfile(userId);
  if (!UUID.test(groupId)) throw notFound('Group not found', 'group_not_found');
  const me = await db.groupMember.findFirst({
    where: { userId, groupId, status: 'ACTIVE', group: visibleGroup },
    select: { id: true, group: { select: { name: true } } },
  });
  if (!me) throw notFound('Group not found', 'group_not_found');

  const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);
  // A clash on 32^8 codes is very unlikely; try again rather than fail.
  for (let attempt = 0; ; attempt++) {
    const code = newCode();
    try {
      await db.groupInvitation.create({
        data: { groupId, createdByMemberId: me.id, tokenHash: hashCode(code), expiresAt },
        select: { id: true },
      });
      return { code: formatCode(code), url: inviteUrl(origin, code), groupName: me.group.name, expiresAt };
    } catch (e) {
      const clash = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
      if (!clash || attempt >= 2) throw e;
    }
  }
}

const invitationSelect = {
  expiresAt: true,
  revokedAt: true,
  createdBy: { select: memberSelect },
  group: {
    select: {
      id: true,
      name: true,
      avatarKey: true,
      _count: { select: { members: { where: { status: 'ACTIVE' } } } },
      members: {
        where: { status: 'ACTIVE' },
        select: memberSelect,
        orderBy: { joinedAt: 'asc' },
        take: 3,
      },
    },
  },
} satisfies Prisma.GroupInvitationSelect;

/** The invitation behind [raw], or the reason it can't be used. */
async function findInvitation(raw: string) {
  const code = normalizeCode(raw);
  if (!code) throw notFound('Invitation not found', 'invitation_not_found');
  const invitation = await db.groupInvitation.findFirst({
    where: { tokenHash: hashCode(code), group: visibleGroup },
    select: invitationSelect,
  });
  if (!invitation) throw notFound('Invitation not found', 'invitation_not_found');
  if (invitation.revokedAt || invitation.expiresAt <= new Date()) {
    throw new HttpError(410, 'invitation_expired', 'This invitation has expired');
  }
  return { code, invitation };
}

async function membership(userId: string, groupId: string) {
  return db.groupMember.findUnique({
    where: { groupId_userId: { groupId, userId } },
    select: { id: true, status: true },
  });
}

/**
 * GR-03: what the join screen shows before the member taps "Tham gia": the group, who invited
 * them and whether they are already in it. 404 `invitation_not_found`, 410 `invitation_expired`.
 */
export async function previewInvitation(userId: string, raw: string) {
  await getProfile(userId);
  const { code, invitation } = await findInvitation(raw);
  const { group } = invitation;
  const mine = await membership(userId, group.id);
  return {
    code: formatCode(code),
    expiresAt: invitation.expiresAt,
    invitedBy: publicMember(invitation.createdBy),
    group: {
      id: group.id,
      name: group.name,
      avatarKey: group.avatarKey,
      memberCount: group._count.members,
      members: group.members.map(publicMember),
    },
    alreadyMember: mine?.status === 'ACTIVE',
  };
}

/**
 * GR-03: join the group behind an invite code as MEMBER. Someone who left earlier comes back as
 * the same member (their history stays theirs). Joining a group you are already in is a no-op.
 * 409 `group_full` once the group has [MAX_MEMBERS] members.
 */
export async function acceptInvitation(userId: string, raw: string) {
  await getProfile(userId);
  const { invitation } = await findInvitation(raw);
  const groupId = invitation.group.id;

  const joined = await db
    .$transaction(async (tx) => {
      const mine = await tx.groupMember.findUnique({
        where: { groupId_userId: { groupId, userId } },
        select: { id: true, status: true },
      });
      if (mine?.status === 'ACTIVE') return false;
      // Older chat counts as read: a newcomer should not open the group to a pile of unread.
      const now = new Date();
      const count = await tx.groupMember.count({ where: { groupId, status: 'ACTIVE' } });
      const role = count === 0 && mine ? 'OWNER' : 'MEMBER';
      if (count >= MAX_MEMBERS) throw new HttpError(409, 'group_full', 'This group is full');
      const active = mine
        ? await tx.groupMember.update({
            where: { id: mine.id },
            data: { status: 'ACTIVE', leftAt: null, role, joinedAt: now, lastReadAt: now },
          })
        : await tx.groupMember.create({
            data: { groupId, userId, role: count === 0 ? 'OWNER' : 'MEMBER', lastReadAt: now },
          });
      if (count === 0) {
        await tx.plan.updateMany({
          where: { groupId, status: 'ACTIVE', buyer: { status: 'LEFT' } },
          data: { buyerMemberId: active.id },
        });
      }
      return true;
    })
    .catch((e) => {
      // Two taps at once: the other request already added the member.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return false;
      throw e;
    });

  return { groupId, groupName: invitation.group.name, joined, alreadyMember: !joined };
}
