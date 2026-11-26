import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGroupInput } from './schema';
import { createGroup, listGroups, listKnownPeople } from './service';

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    user: { findUnique: vi.fn(), findMany: vi.fn() },
    group: { create: vi.fn() },
    groupMember: { createMany: vi.fn(), findMany: vi.fn() },
    $transaction: vi.fn(),
  },
}));
vi.mock('@/lib/db', () => ({ db: mockDb }));

const creator = {
  id: '00000000-0000-4000-8000-000000000b01',
  displayName: 'Vũ',
  phoneNumber: '+84911111111',
};
const friend = {
  id: '00000000-0000-4000-8000-000000000b02',
  displayName: 'Thảo',
  phoneNumber: '+84922222222',
};
const demo = { id: '00000000-0000-4000-8000-000000000a03', displayName: 'Demo', phoneNumber: '+10000000003' };
const group = {
  id: 'group-1',
  name: 'Hội ăn trưa',
  description: null,
  avatarKey: null,
  createdAt: new Date(),
};

function memberRow(user: typeof creator, role: string, id: string) {
  return { id, role, userId: user.id, user: { displayName: user.displayName, avatarKey: null } };
}

describe('groups service', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockDb.$transaction.mockImplementation(async (fn) => fn(mockDb));
    mockDb.user.findUnique.mockResolvedValue(creator);
    mockDb.group.create.mockResolvedValue(group);
    mockDb.user.findMany.mockResolvedValue([friend]);
    mockDb.groupMember.findMany.mockResolvedValue([
      memberRow(friend, 'MEMBER', 'm2'),
      memberRow(creator, 'OWNER', 'm1'),
    ]);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('validates the input', () => {
    expect(() => createGroupInput({ name: '  ' })).toThrow('Invalid name');
    expect(() => createGroupInput({ name: 'x'.repeat(101) })).toThrow('Invalid name');
    expect(() => createGroupInput({ name: 'A', createdById: creator.id })).toThrow('Unknown field');
    expect(() => createGroupInput({ name: 'A', memberPhoneNumbers: 'x' })).toThrow('must be a list');
    expect(() => createGroupInput({ name: 'A', memberPhoneNumbers: ['abc'] })).toThrow();
    const many = Array.from({ length: 50 }, (_, i) => `+849${String(i).padStart(8, '0')}`);
    expect(() => createGroupInput({ name: 'A', memberPhoneNumbers: many })).toThrow('Too many members');
    // Local and international forms of one number count once.
    expect(createGroupInput({ name: ' A ', memberPhoneNumbers: ['0922222222', '+84922222222'] })).toEqual({
      name: 'A',
      description: null,
      memberPhoneNumbers: ['+84922222222'],
    });
  });

  it('makes the creator the first member and owner', async () => {
    const result = await createGroup(creator.id, {
      name: 'Hội ăn trưa',
      memberPhoneNumbers: ['0922222222', creator.phoneNumber],
    });
    const rows = mockDb.groupMember.createMany.mock.calls[0][0].data;
    expect(rows).toEqual([
      { groupId: group.id, userId: creator.id, role: 'OWNER' },
      { groupId: group.id, userId: friend.id, role: 'MEMBER' },
    ]);
    expect(mockDb.group.create.mock.calls[0][0].data).toEqual({
      name: 'Hội ăn trưa',
      description: null,
      createdById: creator.id,
    });
    // The creator's own phone is not looked up as an invitee.
    expect(mockDb.user.findMany.mock.calls[0][0].where.phoneNumber.in).toEqual([friend.phoneNumber]);
    expect(result).toMatchObject({ id: group.id, role: 'OWNER', memberCount: 2 });
    expect(result.members.map((m) => m.userId)).toEqual([creator.id, friend.id]);
    expect(result.members[0]).toEqual({
      memberId: 'm1',
      userId: creator.id,
      displayName: 'Vũ',
      avatarKey: null,
      role: 'OWNER',
    });
  });

  it('creates a group with only the creator', async () => {
    mockDb.groupMember.findMany.mockResolvedValue([memberRow(creator, 'OWNER', 'm1')]);
    const result = await createGroup(creator.id, { name: 'Một mình' });
    expect(mockDb.user.findMany).not.toHaveBeenCalled();
    expect(result.memberCount).toBe(1);
  });

  it('creates nothing when a phone has no account', async () => {
    mockDb.user.findMany.mockResolvedValue([]);
    await expect(
      createGroup(creator.id, { name: 'A', memberPhoneNumbers: ['0933333333'] }),
    ).rejects.toMatchObject({
      status: 404,
      code: 'member_not_found',
      message: expect.stringContaining('+84933333333'),
    });
    expect(mockDb.group.create).not.toHaveBeenCalled();
  });

  it('hides demo accounts outside demo mode', async () => {
    mockDb.user.findMany.mockResolvedValue([demo]);
    await expect(
      createGroup(creator.id, { name: 'A', memberPhoneNumbers: [demo.phoneNumber] }),
    ).rejects.toMatchObject({ status: 404 });
    vi.stubEnv('DEMO_MODE', 'true');
    await createGroup(creator.id, { name: 'A', memberPhoneNumbers: [demo.phoneNumber] });
    expect(mockDb.group.create).toHaveBeenCalledTimes(1);
  });

  it('rejects an unknown creator', async () => {
    mockDb.user.findUnique.mockResolvedValue(null);
    await expect(createGroup(creator.id, { name: 'A' })).rejects.toMatchObject({ status: 401 });
  });

  it('lists only active, non-archived groups, newest first', async () => {
    mockDb.groupMember.findMany.mockResolvedValue([
      { role: 'OWNER', group: { ...group, _count: { members: 3 } } },
    ]);
    expect(await listGroups(creator.id)).toEqual([
      {
        id: group.id,
        name: group.name,
        avatarKey: null,
        createdAt: group.createdAt,
        role: 'OWNER',
        memberCount: 3,
      },
    ]);
    const query = mockDb.groupMember.findMany.mock.calls[0][0];
    expect(query.where).toMatchObject({ userId: creator.id, status: 'ACTIVE' });
    expect(query.where.group.OR).toEqual([
      { demoFixtureRun: null },
      { demoFixtureRun: { archivedAt: null } },
    ]);
    expect(query.orderBy).toEqual({ group: { createdAt: 'desc' } });
  });

  it('suggests people from shared active groups, most shared first', async () => {
    mockDb.groupMember.findMany.mockResolvedValue([
      { groupId: 'g1', user: { ...friend, avatarKey: null } },
      { groupId: 'g1', user: { ...demo, avatarKey: null } },
      { groupId: 'g2', user: { ...demo, avatarKey: null } },
    ]);
    // Demo accounts are hidden outside demo mode.
    expect((await listKnownPeople(creator.id)).map((p) => p.userId)).toEqual([friend.id]);
    vi.stubEnv('DEMO_MODE', 'true');
    expect(await listKnownPeople(creator.id)).toEqual([
      {
        userId: demo.id,
        displayName: 'Demo',
        avatarKey: null,
        phoneNumber: demo.phoneNumber,
        sharedGroups: 2,
      },
      {
        userId: friend.id,
        displayName: 'Thảo',
        avatarKey: null,
        phoneNumber: friend.phoneNumber,
        sharedGroups: 1,
      },
    ]);
    const where = mockDb.groupMember.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ status: 'ACTIVE', userId: { not: creator.id } });
    expect(where.group.members).toEqual({ some: { userId: creator.id, status: 'ACTIVE' } });
  });
});
