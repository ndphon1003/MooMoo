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
    select: { id: true, displayName: true, phoneNumber: true },
  });
  return seeded
    .filter((user) =>
      demoAccounts.some((account) => account.id === user.id && account.phoneNumber === user.phoneNumber),
    )
    .map(({ id, displayName, phoneNumber }) => ({ id, displayName, phoneNumber }));
}

export async function getProfile(userId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: profileSelect });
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
    status: wallet.status,
    currency: 'VND',
  };
}

// Resolve membership for a specific group rather than trusting a group member ID from a client.
export async function requireGroupMember(userId: string, groupId: string) {
  await getProfile(userId);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(groupId)) {
    throw notFound('Group not found');
  }
  const member = await db.groupMember.findUnique({ where: { groupId_userId: { groupId, userId } } });
  if (!member || member.status !== 'ACTIVE') throw new HttpError(403, 'forbidden', 'Not an active member');
  return member;
}
