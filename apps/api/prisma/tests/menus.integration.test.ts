import { createHash, randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import {
  addItem,
  createTextMenu,
  deleteItem,
  extractMenu,
  getMenuImage,
  listMenus,
  startImageUpload,
  updateItem,
  uploadLocalImage,
} from '@/features/menus';
import { GET as getMenus } from '../../app/api/plans/[planId]/menus/route';

const enabled = process.env.RUN_MENU_DB_TESTS === 'true' || process.env.CI === 'true';
let actor: string;
let outsider: string;
let planId: string;
let memberId: string;

describe.skipIf(!enabled)('Menu Management on disposable PostgreSQL', () => {
  beforeAll(async () => {
    const result = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (result[0]?.name !== 'moomoo' && result[0]?.name !== 'moomoo_menu_test') {
      throw new Error('Refusing to write test data outside a disposable database');
    }
    vi.stubEnv('STORAGE_DRIVER', 'local');
    vi.stubEnv('AI_PROVIDER', 'mock');
    const phone = () =>
      '+199' +
      Math.floor(Math.random() * 1e10)
        .toString()
        .padStart(10, '0');
    const user = await db.user.create({
      data: { displayName: 'Menu test', phoneNumber: phone(), passwordHash: 'test-only' },
    });
    const other = await db.user.create({
      data: { displayName: 'Outsider', phoneNumber: phone(), passwordHash: 'test-only' },
    });
    actor = user.id;
    outsider = other.id;
    const group = await db.group.create({ data: { name: 'Menu test', createdById: actor } });
    const member = await db.groupMember.create({ data: { groupId: group.id, userId: actor, role: 'OWNER' } });
    memberId = member.id;
    const plan = await db.plan.create({
      data: { groupId: group.id, createdByMemberId: memberId, buyerMemberId: memberId, title: 'Menu test' },
    });
    planId = plan.id;
  });

  afterAll(async () => {
    if (planId) await rm('.uploads/menus/' + planId, { recursive: true, force: true });
    vi.unstubAllEnvs();
    await db.$disconnect();
  });

  it('validates auth and denies outsiders', async () => {
    const response = await getMenus(new Request('http://localhost/test'), {
      params: Promise.resolve({ planId }),
    });
    expect(response.status).toBe(401);
    await expect(listMenus(outsider, planId)).rejects.toMatchObject({ status: 403 });
    await expect(createTextMenu(outsider, planId, { rawText: 'A - 100' })).rejects.toMatchObject({
      status: 403,
    });
    await expect(listMenus(actor, randomUUID())).rejects.toMatchObject({ status: 404 });
  });

  it('stores text menu, reprices drafts but not confirmed order snapshots, and soft deletes', async () => {
    const result = await createTextMenu(actor, planId, { rawText: 'Trà - 35000\nDòng lỗi' });
    expect(result.errors).toHaveLength(1);
    const menu = result.menu!;
    expect(menu.items[0].basePrice).toBe('35000');
    const itemId = menu.items[0].id;
    const draft = await db.order.create({ data: { planId, menuId: menu.id, version: 1 } });
    const confirmed = await db.order.create({
      data: {
        planId,
        menuId: menu.id,
        version: 2,
        status: 'CONFIRMED',
        confirmedByMemberId: memberId,
        confirmedAt: new Date(),
      },
    });
    const line = { memberId, menuItemId: itemId, itemName: 'Trà', quantity: 1, unitPrice: 35000n };
    const d = await db.orderItem.create({ data: { ...line, orderId: draft.id } });
    const c = await db.orderItem.create({ data: { ...line, orderId: confirmed.id } });
    await updateItem(actor, planId, menu.id, itemId, { basePrice: 40000 });
    expect((await db.orderItem.findUniqueOrThrow({ where: { id: d.id } })).unitPrice).toBe(40000n);
    expect((await db.orderItem.findUniqueOrThrow({ where: { id: c.id } })).unitPrice).toBe(35000n);
    const added = await addItem(actor, planId, menu.id, { name: 'Cà phê', basePrice: 25000 });
    expect(added.basePrice).toBe('25000');
    await deleteItem(actor, planId, menu.id, itemId);
    expect((await db.menuItem.findUniqueOrThrow({ where: { id: itemId } })).isAvailable).toBe(false);
    expect((await db.order.findUniqueOrThrow({ where: { id: draft.id } })).processingStatus).toBe('PENDING');
  });

  it('uploads an image locally, reads it and extracts deterministic mock data', async () => {
    const image = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const sha256 = createHash('sha256').update(image).digest('hex');
    const intent = await startImageUpload(actor, planId, {
      contentType: 'image/jpeg',
      size: image.length,
      sha256,
    });
    await expect(extractMenu(actor, planId, { imageIds: [intent.imageId] })).rejects.toMatchObject({
      code: 'image_not_uploaded',
    });
    const request = () =>
      new Request('http://localhost/upload', { method: 'PUT', body: new Uint8Array(image) });
    await expect(uploadLocalImage(outsider, planId, intent.imageId, request())).rejects.toMatchObject({
      status: 403,
    });
    await uploadLocalImage(actor, planId, intent.imageId, request());
    expect((await getMenuImage(actor, planId, intent.imageId)).bytes).toEqual(image);
    const result = await extractMenu(actor, planId, { imageIds: [intent.imageId] });
    expect(result.provider).toBe('mock');
    expect(result.menu.processingStatus).toBe('READY');
    expect(result.menu.items[0].options).toHaveLength(2);
    await expect(extractMenu(actor, planId, { imageIds: [randomUUID()] })).rejects.toMatchObject({
      status: 404,
    });
  });
});
