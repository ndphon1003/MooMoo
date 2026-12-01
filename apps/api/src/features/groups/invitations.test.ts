import { Prisma } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CODE_ALPHABET, formatCode, hashCode, newCode, normalizeCode } from './invite-code';
import { acceptInvitation, createInvitation, inviteUrl, MAX_MEMBERS, previewInvitation } from './invitations';

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    user: { findUnique: vi.fn() },
    groupMember: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    groupInvitation: { create: vi.fn(), findFirst: vi.fn() },
    $transaction: vi.fn(),
  },
}));
vi.mock('@/lib/db', () => ({ db: mockDb }));

const groupId = '00000000-0000-4000-8000-0000000000c1';
const owner = {
  id: '00000000-0000-4000-8000-000000000b01',
  displayName: 'Phôn',
  phoneNumber: '+84911111111',
};
const guest = {
  id: '00000000-0000-4000-8000-000000000b02',
  displayName: 'Thảo',
  phoneNumber: '+84922222222',
};
const ownerMember = {
  id: 'm-phon',
  role: 'OWNER',
  userId: owner.id,
  user: { displayName: 'Phôn', avatarKey: null },
};

function invitation(extra: Record<string, unknown> = {}) {
  return {
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
    createdBy: ownerMember,
    group: {
      id: groupId,
      name: 'Hội ăn trưa',
      avatarKey: null,
      _count: { members: 3 },
      members: [ownerMember],
    },
    ...extra,
  };
}

describe('invite codes', () => {
  it('makes readable codes and reads them back however they are typed', () => {
    const code = newCode();
    expect(code).toHaveLength(8);
    expect([...code].every((c) => CODE_ALPHABET.includes(c))).toBe(true);
    expect(CODE_ALPHABET).not.toMatch(/[01ILO]/);

    expect(formatCode('K7QM2XPD')).toBe('K7QM-2XPD');
    expect(normalizeCode(' k7qm-2xpd ')).toBe('K7QM2XPD');
    expect(normalizeCode('K7QM 2XPD')).toBe('K7QM2XPD');
    expect(normalizeCode('https://moomoo.app/join/K7QM-2XPD')).toBe('K7QM2XPD');
    expect(normalizeCode('moomoo://join/k7qm2xpd')).toBe('K7QM2XPD');
    expect(normalizeCode('K7QM-2XP')).toBeNull();
    expect(normalizeCode('K7QM-2XP0')).toBeNull(); // 0 is not in the alphabet
    expect(normalizeCode('')).toBeNull();
  });

  it('builds the share link from the public URL, else the Render URL, else the request origin', () => {
    vi.stubEnv('PUBLIC_APP_URL', '');
    vi.stubEnv('RENDER_EXTERNAL_URL', '');
    expect(inviteUrl('http://10.0.2.2:3001', 'K7QM2XPD')).toBe('http://10.0.2.2:3001/join/K7QM-2XPD');
    vi.stubEnv('RENDER_EXTERNAL_URL', 'https://moomoo-api.onrender.com');
    expect(inviteUrl('http://localhost:10000', 'K7QM2XPD')).toBe(
      'https://moomoo-api.onrender.com/join/K7QM-2XPD',
    );
    vi.stubEnv('PUBLIC_APP_URL', 'https://moomoo.example/');
    expect(inviteUrl('http://internal:3000', 'K7QM2XPD')).toBe('https://moomoo.example/join/K7QM-2XPD');
    vi.unstubAllEnvs();
  });
});

describe('group invitations', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockDb.$transaction.mockImplementation(async (fn) => fn(mockDb));
    mockDb.user.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
      [owner, guest].find((u) => u.id === where.id),
    );
    mockDb.groupInvitation.findFirst.mockResolvedValue(invitation());
    mockDb.groupInvitation.create.mockResolvedValue({ id: 'inv-1' });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('lets an active member create an invite and stores only its hash', async () => {
    mockDb.groupMember.findFirst.mockResolvedValue({ id: 'm-phon', group: { name: 'Hội ăn trưa' } });
    const before = Date.now();
    const result = await createInvitation(owner.id, groupId, 'http://10.0.2.2:3001');

    expect(result.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(result.url).toBe(`http://10.0.2.2:3001/join/${result.code}`);
    expect(result.groupName).toBe('Hội ăn trưa');
    const data = mockDb.groupInvitation.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ groupId, createdByMemberId: 'm-phon' });
    expect(data.tokenHash).toBe(hashCode(result.code.replace('-', '')));
    expect(JSON.stringify(data)).not.toContain(result.code.replace('-', ''));
    // A week from now.
    const days = (data.expiresAt.getTime() - before) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);
    // Only active members of a visible group.
    expect(mockDb.groupMember.findFirst.mock.calls[0][0].where).toMatchObject({
      userId: owner.id,
      groupId,
      status: 'ACTIVE',
    });
  });

  it('refuses to invite into a group the caller is not in', async () => {
    mockDb.groupMember.findFirst.mockResolvedValue(null);
    await expect(createInvitation(guest.id, groupId, 'http://x')).rejects.toMatchObject({
      status: 404,
      code: 'group_not_found',
    });
    await expect(createInvitation(guest.id, 'not-a-uuid', 'http://x')).rejects.toMatchObject({ status: 404 });
    expect(mockDb.groupInvitation.create).not.toHaveBeenCalled();
  });

  it('tries a new code when one clashes', async () => {
    mockDb.groupMember.findFirst.mockResolvedValue({ id: 'm-phon', group: { name: 'Hội ăn trưa' } });
    mockDb.groupInvitation.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' }),
    );
    await createInvitation(owner.id, groupId, 'http://x');
    expect(mockDb.groupInvitation.create).toHaveBeenCalledTimes(2);
  });

  it('previews the group behind a code, looked up by hash', async () => {
    mockDb.groupMember.findUnique.mockResolvedValue(null);
    const preview = await previewInvitation(guest.id, 'k7qm-2xpd');
    expect(mockDb.groupInvitation.findFirst.mock.calls[0][0].where.tokenHash).toBe(hashCode('K7QM2XPD'));
    expect(preview).toMatchObject({
      code: 'K7QM-2XPD',
      invitedBy: { displayName: 'Phôn', role: 'OWNER' },
      group: { id: groupId, name: 'Hội ăn trưa', memberCount: 3 },
      alreadyMember: false,
    });
  });

  it('tells apart unknown, expired and revoked codes', async () => {
    await expect(previewInvitation(guest.id, 'nope')).rejects.toMatchObject({
      status: 404,
      code: 'invitation_not_found',
    });
    mockDb.groupInvitation.findFirst.mockResolvedValue(null);
    await expect(previewInvitation(guest.id, 'K7QM-2XPD')).rejects.toMatchObject({ status: 404 });
    mockDb.groupInvitation.findFirst.mockResolvedValue(invitation({ expiresAt: new Date(Date.now() - 1) }));
    await expect(acceptInvitation(guest.id, 'K7QM-2XPD')).rejects.toMatchObject({
      status: 410,
      code: 'invitation_expired',
    });
    mockDb.groupInvitation.findFirst.mockResolvedValue(invitation({ revokedAt: new Date() }));
    await expect(acceptInvitation(guest.id, 'K7QM-2XPD')).rejects.toMatchObject({ status: 410 });
    expect(mockDb.groupMember.create).not.toHaveBeenCalled();
  });

  it('adds the guest as a member', async () => {
    mockDb.groupMember.findUnique.mockResolvedValue(null);
    mockDb.groupMember.count.mockResolvedValue(3);
    const result = await acceptInvitation(guest.id, 'K7QM-2XPD');
    expect(result).toEqual({ groupId, groupName: 'Hội ăn trưa', joined: true, alreadyMember: false });
    const { data } = mockDb.groupMember.create.mock.calls[0][0];
    expect(data).toMatchObject({ groupId, userId: guest.id, role: 'MEMBER' });
    // Chat from before they joined does not count as unread.
    expect(data.lastReadAt).toBeInstanceOf(Date);
  });

  it('does nothing for someone already in the group', async () => {
    mockDb.groupMember.findUnique.mockResolvedValue({ id: 'm-phon', status: 'ACTIVE' });
    expect(await previewInvitation(owner.id, 'K7QM-2XPD')).toMatchObject({ alreadyMember: true });
    const result = await acceptInvitation(owner.id, 'K7QM-2XPD');
    expect(result).toMatchObject({ joined: false, alreadyMember: true });
    expect(mockDb.groupMember.create).not.toHaveBeenCalled();
    expect(mockDb.groupMember.update).not.toHaveBeenCalled();
  });

  it('brings back a member who left, as a plain member', async () => {
    mockDb.groupMember.findUnique.mockResolvedValue({ id: 'm-thao', status: 'LEFT' });
    mockDb.groupMember.count.mockResolvedValue(2);
    await acceptInvitation(guest.id, 'K7QM-2XPD');
    const update = mockDb.groupMember.update.mock.calls[0][0];
    expect(update.where).toEqual({ id: 'm-thao' });
    expect(update.data).toMatchObject({ status: 'ACTIVE', leftAt: null, role: 'MEMBER' });
    expect(mockDb.groupMember.create).not.toHaveBeenCalled();
  });

  it('refuses a full group', async () => {
    mockDb.groupMember.findUnique.mockResolvedValue(null);
    mockDb.groupMember.count.mockResolvedValue(MAX_MEMBERS);
    await expect(acceptInvitation(guest.id, 'K7QM-2XPD')).rejects.toMatchObject({
      status: 409,
      code: 'group_full',
    });
  });

  it('treats a double tap as already joined', async () => {
    mockDb.groupMember.findUnique.mockResolvedValue(null);
    mockDb.groupMember.count.mockResolvedValue(3);
    mockDb.groupMember.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' }),
    );
    expect(await acceptInvitation(guest.id, 'K7QM-2XPD')).toMatchObject({
      joined: false,
      alreadyMember: true,
    });
  });
});
