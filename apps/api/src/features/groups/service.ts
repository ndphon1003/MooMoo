import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { HttpError } from '@/lib/http';
import { demoEnabled, getProfile, isDemoPhone } from '@/features/users';
import { createGroupInput } from './schema';

const memberSelect = {
  id: true,
  role: true,
  userId: true,
  user: { select: { displayName: true, avatarKey: true } },
} satisfies Prisma.GroupMemberSelect;

type MemberRow = Prisma.GroupMemberGetPayload<{ select: typeof memberSelect }>;

// Explicit allowlist: members carry only what the group screens draw.
function publicMember(member: MemberRow) {
  return {
    memberId: member.id,
    userId: member.userId,
    displayName: member.user.displayName,
    avatarKey: member.user.avatarKey,
    role: member.role,
  };
}

/**
 * GR-01: create a group. The creator becomes its first member (OWNER); everyone in
 * memberPhoneNumbers joins as MEMBER. Every phone must belong to a registered user,
 * otherwise nothing is created and the error lists the unknown numbers.
 */
export async function createGroup(userId: string, body: Record<string, unknown>) {
  const input = createGroupInput(body);
  const creator = await getProfile(userId);
  const demoMode = demoEnabled();

  const phones = input.memberPhoneNumbers.filter((phone) => phone !== creator.phoneNumber);
  const invited = phones.length
    ? await db.user.findMany({
        where: { phoneNumber: { in: phones } },
        select: { id: true, phoneNumber: true },
      })
    : [];
  // Demo accounts are invisible outside demo mode, exactly like login treats them.
  const found = invited
    .filter((user) => demoMode || !isDemoPhone(user.phoneNumber))
    .sort((a, b) => phones.indexOf(a.phoneNumber) - phones.indexOf(b.phoneNumber));
  const missing = phones.filter((phone) => !found.some((user) => user.phoneNumber === phone));
  if (missing.length) {
    throw new HttpError(404, 'member_not_found', `No MooMoo account for ${missing.join(', ')}`);
  }

  const group = await db.$transaction(async (tx) => {
    const created = await tx.group.create({
      data: { name: input.name, description: input.description, createdById: creator.id },
      select: { id: true, name: true, description: true, avatarKey: true, createdAt: true },
    });
    await tx.groupMember.createMany({
      data: [
        { groupId: created.id, userId: creator.id, role: 'OWNER' },
        ...found.map((user) => ({ groupId: created.id, userId: user.id, role: 'MEMBER' })),
      ],
    });
    const members = await tx.groupMember.findMany({
      where: { groupId: created.id },
      select: memberSelect,
      orderBy: { joinedAt: 'asc' },
    });
    return { ...created, members };
  });

  // Owner first, then members in the order the creator added them.
  const order = [creator.id, ...found.map((user) => user.id)];
  const members = group.members
    .map(publicMember)
    .sort((a, b) => order.indexOf(a.userId) - order.indexOf(b.userId));
  return {
    id: group.id,
    name: group.name,
    description: group.description,
    avatarKey: group.avatarKey,
    createdAt: group.createdAt,
    role: 'OWNER' as const,
    memberCount: members.length,
    members,
  };
}

/**
 * The signed-in user's active groups, newest first, so a group created in GR-01 shows
 * at the top of the home list. Archived demo groups are left out. GR-02 builds on this.
 */
export async function listGroups(userId: string) {
  await getProfile(userId);
  const memberships = await db.groupMember.findMany({
    where: {
      userId,
      status: 'ACTIVE',
      group: { OR: [{ demoFixtureRun: null }, { demoFixtureRun: { archivedAt: null } }] },
    },
    select: {
      role: true,
      group: {
        select: {
          id: true,
          name: true,
          avatarKey: true,
          createdAt: true,
          _count: { select: { members: { where: { status: 'ACTIVE' } } } },
        },
      },
    },
    orderBy: { group: { createdAt: 'desc' } },
  });
  return memberships.map(({ role, group }) => ({
    id: group.id,
    name: group.name,
    avatarKey: group.avatarKey,
    createdAt: group.createdAt,
    role,
    memberCount: group._count.members,
  }));
}

/**
 * People the caller already shares an active group with, for the "create group" picker.
 * No friends table: knowing someone means being in a group together. Most shared groups first.
 * Phone numbers are returned because createGroup takes members by phone.
 */
export async function listKnownPeople(userId: string) {
  await getProfile(userId);
  const rows = await db.groupMember.findMany({
    where: {
      status: 'ACTIVE',
      userId: { not: userId },
      group: {
        members: { some: { userId, status: 'ACTIVE' } },
        OR: [{ demoFixtureRun: null }, { demoFixtureRun: { archivedAt: null } }],
      },
    },
    select: {
      groupId: true,
      user: { select: { id: true, displayName: true, avatarKey: true, phoneNumber: true } },
    },
  });
  const demoMode = demoEnabled();
  const people = new Map<string, { user: (typeof rows)[number]['user']; groups: Set<string> }>();
  for (const { groupId, user } of rows) {
    if (!demoMode && isDemoPhone(user.phoneNumber)) continue;
    const entry = people.get(user.id) ?? { user, groups: new Set<string>() };
    entry.groups.add(groupId);
    people.set(user.id, entry);
  }
  return [...people.values()]
    .sort(
      (a, b) => b.groups.size - a.groups.size || a.user.displayName.localeCompare(b.user.displayName, 'vi'),
    )
    .slice(0, 50)
    .map(({ user, groups }) => ({
      userId: user.id,
      displayName: user.displayName,
      avatarKey: user.avatarKey,
      phoneNumber: user.phoneNumber,
      sharedGroups: groups.size,
    }));
}
