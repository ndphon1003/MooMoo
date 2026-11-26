import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { conflict, HttpError, notFound } from '@/lib/http';
import { hashPassword, issueToken, unauthorized, verifyPassword } from './auth';
import { demoAccounts, demoEnabled, isDemoPhone } from './demo';
import { loginInput, profileInput, registerInput } from './schema';

const profileSelect = {
  id: true,
  displayName: true,
  phoneNumber: true,
  avatarKey: true,
  email: true,
  dateOfBirth: true,
  bio: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

type Profile = Prisma.UserGetPayload<{ select: typeof profileSelect }>;

// Explicit allowlist: never spread a database User into an API response.
function publicProfile(user: Profile): Profile {
  return {
    id: user.id,
    displayName: user.displayName,
    phoneNumber: user.phoneNumber,
    avatarKey: user.avatarKey,
    email: user.email,
    dateOfBirth: user.dateOfBirth,
    bio: user.bio,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function uniqueConflict(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw conflict('Phone number or email is already in use');
  }
  throw error;
}

export async function register(body: Record<string, unknown>) {
  const input = registerInput(body);
  if (isDemoPhone(input.phoneNumber)) throw conflict('Phone number is reserved');
  const passwordHash = await hashPassword(input.password);
  // Generate the token inside the transaction so a missing JWT secret cannot leave a new account behind.
  try {
    return await db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { displayName: input.displayName, phoneNumber: input.phoneNumber, passwordHash },
        select: profileSelect,
      });
      return { user: publicProfile(user), ...issueToken(user.id) };
    });
  } catch (error) {
    uniqueConflict(error);
  }
}

export async function login(body: Record<string, unknown>) {
  const input = loginInput(body);
  const user = await db.user.findUnique({
    where: { phoneNumber: input.phoneNumber },
    select: { ...profileSelect, passwordHash: true },
  });
  const valid = await verifyPassword(input.password, user?.passwordHash ?? '');
  if (!user || !valid || (isDemoPhone(input.phoneNumber) && !demoEnabled())) throw unauthorized();
  return { user: publicProfile(user), ...issueToken(user.id) };
}

export async function listDemoAccounts() {
  if (!demoEnabled()) throw notFound('Demo mode is disabled');
  const seeded = await db.user.findMany({
    where: { id: { in: demoAccounts.map((account) => account.id) } },
    select: { id: true, displayName: true, phoneNumber: true, avatarKey: true },
  });
  return seeded
    .filter((user) =>
      demoAccounts.some((account) => account.id === user.id && account.phoneNumber === user.phoneNumber),
    )
    .map(({ id, displayName, phoneNumber, avatarKey }) => ({ id, displayName, phoneNumber, avatarKey }));
}

// Accept the caller's transaction client when resolving group-scoped identities.
type UserReadDb = Pick<typeof db, 'user' | 'groupMember' | 'demoFixtureRun'>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getProfile(userId: string, client: Pick<UserReadDb, 'user'> = db) {
  const user = await client.user.findUnique({ where: { id: userId }, select: profileSelect });
  if (!user || (isDemoPhone(user.phoneNumber) && !demoEnabled())) throw unauthorized();
  return publicProfile(user);
}

export async function updateProfile(userId: string, body: Record<string, unknown>) {
  const data = profileInput(body);
  await getProfile(userId);
  try {
    const user = await db.user.update({ where: { id: userId }, data, select: profileSelect });
    return publicProfile(user);
  } catch (error) {
    uniqueConflict(error);
  }
}

export async function getWallet(userId: string) {
  await getProfile(userId);
  const wallet = await db.wallet.findUnique({
    where: { userId },
    select: { id: true, phoneNumber: true, balance: true, mode: true, status: true },
  });
  if (!wallet) throw new HttpError(500, 'wallet_missing', 'Wallet is not provisioned');
  return {
    id: wallet.id,
    phoneNumber: wallet.phoneNumber,
    balance: wallet.balance.toString(),
    mode: wallet.mode,
    walletMode: 'simulated' as const,
    status: wallet.status,
    currency: 'VND',
  };
}

// Resolve membership for a specific group rather than trusting a group member ID from a client.
export async function requireGroupMember(userId: string, groupId: string, client: UserReadDb = db) {
  await getProfile(userId, client);
  if (!uuid.test(groupId)) {
    throw notFound('Group not found');
  }
  const member = await client.groupMember.findUnique({ where: { groupId_userId: { groupId, userId } } });
  if (!member || member.status !== 'ACTIVE') throw new HttpError(403, 'forbidden', 'Not an active member');
  const fixture = await client.demoFixtureRun.findUnique({
    where: { groupId },
    select: { archivedAt: true },
  });
  if (fixture?.archivedAt) throw new HttpError(403, 'forbidden', 'Demo group is archived');
  return member;
}

// Shared live identity for chat/order/bill rendering and recipient mapping.
async function memberIdentity(
  actorUserId: string,
  groupId: string,
  memberId: string,
  client: UserReadDb,
  activeOnly: boolean,
) {
  await requireGroupMember(actorUserId, groupId, client);
  if (!uuid.test(memberId)) throw notFound('Member not found');
  const member = await client.groupMember.findFirst({
    where: { id: memberId, groupId, ...(activeOnly ? { status: 'ACTIVE' } : {}) },
    select: {
      id: true,
      user: {
        select: {
          id: true,
          displayName: true,
          avatarKey: true,
          phoneNumber: true,
          wallet: { select: { id: true, phoneNumber: true, mode: true, status: true } },
        },
      },
    },
  });
  if (!member || (isDemoPhone(member.user.phoneNumber) && !demoEnabled())) {
    throw notFound('Member not found');
  }
  return member;
}

export async function getMemberProfile(
  actorUserId: string,
  groupId: string,
  memberId: string,
  client: UserReadDb = db,
) {
  const { id, user } = await memberIdentity(actorUserId, groupId, memberId, client, false);
  return { memberId: id, userId: user.id, displayName: user.displayName, avatarKey: user.avatarKey };
}

// Payments must call this inside their transaction and separately authorize the payer/receiver action.
export async function resolveRecipientWallet(
  actorUserId: string,
  groupId: string,
  recipientMemberId: string,
  client: UserReadDb = db,
) {
  const { id, user } = await memberIdentity(actorUserId, groupId, recipientMemberId, client, true);
  const wallet = user.wallet;
  if (
    !wallet ||
    wallet.mode !== 'SIMULATED' ||
    wallet.status !== 'ACTIVE' ||
    wallet.phoneNumber !== user.phoneNumber
  ) {
    throw conflict('Recipient wallet is unavailable', 'wallet_unavailable');
  }
  return {
    memberId: id,
    userId: user.id,
    displayName: user.displayName,
    avatarKey: user.avatarKey,
    walletId: wallet.id,
    phoneNumber: wallet.phoneNumber,
    mode: 'SIMULATED' as const,
    walletMode: 'simulated' as const,
  };
}
