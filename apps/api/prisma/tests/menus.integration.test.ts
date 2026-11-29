import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import * as menuAI from '@/features/menus/ai';
import {
  addItem,
  createTextMenu,
  deleteItem,
  extractMenu,
  replaceTextMenu,
  replaceImageMenu,
  getMenuImage,
  listMenus,
  startImageUpload,
  updateItem,
  uploadLocalImage,
} from '@/features/menus';
import { addItem as addOrderItem, confirmOrder, generateOrder } from '@/features/orders';
import { POST as postGenerate } from '../../app/api/plans/[planId]/orders/generate/route';
import { issueToken } from '../../src/features/users/auth';
import { POST as createPlan, GET as listPlans } from '../../app/api/groups/[groupId]/plans/route';
import { GET as getPlan } from '../../app/api/plans/[planId]/route';
import { GET as getMenus } from '../../app/api/plans/[planId]/menus/route';
import { POST as postText } from '../../app/api/plans/[planId]/menus/text/route';
import { POST as postExtract } from '../../app/api/plans/[planId]/menus/extract/route';
import { POST as postImage } from '../../app/api/plans/[planId]/menu-images/route';
import { GET as getImage, PUT as putImage } from '../../app/api/plans/[planId]/menu-images/[imageId]/route';
import { POST as postItem } from '../../app/api/plans/[planId]/menus/[menuId]/items/route';
import {
  PATCH as patchItem,
  DELETE as removeItem,
} from '../../app/api/plans/[planId]/menus/[menuId]/items/[itemId]/route';

const enabled = process.env.RUN_MENU_DB_TESTS === 'true' || process.env.CI === 'true';
let actor: string;
let outsider: string;
let planId: string;
let groupId: string;
let memberId: string;

describe.skipIf(!enabled)('Menu Management on disposable PostgreSQL', () => {
  beforeAll(async () => {
    const result = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (!['moomoo', 'moomoo_menu_test', 'moomoo_menu_test_latest'].includes(result[0]?.name)) {
      throw new Error('Refusing to write test data outside a disposable database');
    }
    vi.stubEnv('STORAGE_DRIVER', 'local');
    vi.stubEnv('AI_PROVIDER', 'mock');
    vi.stubEnv('JWT_SECRET', randomBytes(32).toString('hex'));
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
    groupId = group.id;
    const member = await db.groupMember.create({ data: { groupId: group.id, userId: actor, role: 'OWNER' } });
    memberId = member.id;
    const response = await createPlan(
      new Request('http://localhost/api/plans', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + issueToken(actor).accessToken },
        body: JSON.stringify({ title: 'Menu test' }),
      }),
      { params: Promise.resolve({ groupId }) },
    );
    expect(response.status).toBe(201);
    const plan = await response.json();
    expect(plan).toMatchObject({
      groupId,
      createdByMemberId: memberId,
      buyerMemberId: memberId,
      status: 'ACTIVE',
      stage: 'NO_MENU',
    });
    planId = plan.id;
  });

  afterAll(async () => {
    if (planId) await rm('.uploads/menus/' + planId, { recursive: true, force: true });
    vi.unstubAllEnvs();
    await db.$disconnect();
  });

  it('protects plan creation, listing and detail with JWT and group membership', async () => {
    const groupContext = { params: Promise.resolve({ groupId }) };
    const planContext = { params: Promise.resolve({ planId }) };
    const request = (method: string, token?: string, body?: unknown) =>
      new Request('http://localhost/api/plans', {
        method,
        headers: token ? { authorization: 'Bearer ' + token } : {},
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const outsiderToken = issueToken(outsider).accessToken;
    const ownerToken = issueToken(actor).accessToken;
    for (const [token, status] of [
      [undefined, 401],
      ['invalid', 401],
      [outsiderToken, 403],
    ] as const) {
      expect((await createPlan(request('POST', token, { title: 'Blocked' }), groupContext)).status).toBe(
        status,
      );
      expect((await listPlans(request('GET', token), groupContext)).status).toBe(status);
      expect((await getPlan(request('GET', token), planContext)).status).toBe(status);
    }
    const result = await listPlans(request('GET', ownerToken), groupContext);
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('private, no-store');
    expect(await result.json()).toMatchObject({ plans: [{ id: planId, stage: 'NO_MENU' }] });
    const detail = await getPlan(request('GET', ownerToken), planContext);
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({ id: planId, buyerMemberId: memberId });
    expect(
      (await createPlan(request('POST', ownerToken, { title: 'A', buyerMemberId: outsider }), groupContext))
        .status,
    ).toBe(400);
    expect(await db.plan.count({ where: { groupId } })).toBe(1);
    expect(await db.groupMessage.findMany({ where: { groupId } })).toMatchObject([
      { type: 'PLAN', planId, senderMemberId: memberId, content: 'Menu test' },
    ]);
    expect(await db.planMessage.count({ where: { planId } })).toBe(0);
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

  it('requires a valid JWT and active plan membership on every menu endpoint', async () => {
    const ids = { planId, imageId: randomUUID(), menuId: randomUUID(), itemId: randomUUID() };
    const context = { params: Promise.resolve(ids) };
    const endpoints = [
      { method: 'GET', handler: getMenus },
      { method: 'POST', handler: postText, body: { rawText: 'A - 100' } },
      { method: 'POST', handler: postExtract, body: { imageIds: [ids.imageId] } },
      {
        method: 'POST',
        handler: postImage,
        body: { contentType: 'image/jpeg', size: 4, sha256: '0'.repeat(64) },
      },
      { method: 'GET', handler: getImage },
      { method: 'PUT', handler: putImage, body: 'image' },
      { method: 'POST', handler: postItem, body: { name: 'A', basePrice: 100 } },
      { method: 'PATCH', handler: patchItem, body: { basePrice: 100 } },
      { method: 'DELETE', handler: removeItem },
    ];
    const ownerToken = issueToken(actor).accessToken;
    const outsiderToken = issueToken(outsider).accessToken;
    const [header, payload, signature] = ownerToken.split('.');
    const invalid = header + '.' + payload + 'A.' + signature;
    const now = Date.now();
    let expired: string;
    vi.useFakeTimers();
    try {
      vi.setSystemTime(now - 3601_000);
      expired = issueToken(actor).accessToken;
    } finally {
      vi.useRealTimers();
    }
    for (const { method, handler, body } of endpoints) {
      for (const [token, status] of [
        [undefined, 401],
        [invalid, 401],
        [expired, 401],
        [outsiderToken, 403],
      ] as const) {
        const response = await handler(
          new Request('http://localhost/api/test', {
            method,
            headers: {
              'content-type': 'application/json',
              ...(token ? { authorization: 'Bearer ' + token } : {}),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          }),
          context,
        );
        expect(response.status, method + ' status').toBe(status);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        const raw = await response.text();
        expect(raw).not.toContain(ownerToken);
        expect(raw).not.toContain(outsiderToken);
        expect(raw).not.toContain(process.env.JWT_SECRET!);
      }
    }
    const authorized = await getMenus(
      new Request('http://localhost/api/test', { headers: { authorization: 'Bearer ' + ownerToken } }),
      context,
    );
    expect(authorized.status).toBe(200);
    expect(authorized.headers.get('cache-control')).toBe('private, no-store');
    expect(await authorized.json()).toEqual({ menus: [], images: [] });
  });

  it('stores text menu, reprices drafts but not confirmed order snapshots, and soft deletes', async () => {
    const result = await createTextMenu(actor, planId, { rawText: 'Trà - 35000\nDòng lỗi' });
    expect(result.errors).toHaveLength(1);
    const menu = result.menu!;
    expect(menu.itemCount).toBe(1);
    expect(menu.items[0].basePrice).toBe('35000');
    const itemId = menu.items[0].id;
    const draft = await db.order.create({
      data: { planId, version: 1, orderMenus: { create: { menuId: menu.id } } },
    });
    const confirmed = await db.order.create({
      data: {
        planId,
        orderMenus: { create: { menuId: menu.id } },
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
    const listed = await listMenus(actor, planId);
    expect(listed.menus.find((m) => m.id === menu.id)?.itemCount).toBe(2);
    await deleteItem(actor, planId, menu.id, itemId);
    expect((await db.menuItem.findUniqueOrThrow({ where: { id: itemId } })).isAvailable).toBe(false);
    const afterDelete = (await listMenus(actor, planId)).menus.find((m) => m.id === menu.id)!;
    expect(afterDelete.itemCount).toBe(2);
    expect(afterDelete.itemCount).toBe(afterDelete.items.length);
    expect(afterDelete.items.filter((item) => item.isAvailable)).toHaveLength(1);
    expect((await db.order.findUniqueOrThrow({ where: { id: draft.id } })).processingStatus).toBe('PENDING');
  });

  it('keeps option IDs across case changes and ignores disabled duplicate history', async () => {
    const menu = (await createTextMenu(actor, planId, { rawText: 'Trà sữa - 35000' })).menu!;
    const item = await addItem(actor, planId, menu.id, {
      name: 'Trà',
      basePrice: 29000,
      options: [{ optionType: 'TOPPING', name: 'Trân châu', additionalPrice: 5000 }],
    });
    const optionId = item.options[0].id;
    await db.menuItemOption.create({
      data: {
        menuItemId: item.id,
        optionType: 'TOPPING',
        name: 'Trân Châu',
        additionalPrice: 5000n,
        isAvailable: false,
      },
    });
    const changed = await updateItem(actor, planId, menu.id, item.id, {
      options: [{ optionType: 'TOPPING', name: 'Trân Châu', additionalPrice: 6000 }],
    });
    expect(changed.options.filter((option) => option.isAvailable)).toMatchObject([
      { id: optionId, name: 'Trân Châu', additionalPrice: '6000' },
    ]);
    expect(changed.options).toHaveLength(2);
    expect((await updateItem(actor, planId, menu.id, item.id, { basePrice: 30000 })).basePrice).toBe('30000');
    await expect(
      updateItem(actor, planId, menu.id, item.id, {
        options: [
          { optionType: 'TOPPING', name: 'Trân Châu', additionalPrice: 5000 },
          { optionType: 'TOPPING', name: 'trân châu', additionalPrice: 5000 },
        ],
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('updates plan activity for add, edit and soft-delete and sorts multiple plans', async () => {
    const other = await db.plan.create({
      data: { groupId, title: 'Other plan', createdByMemberId: memberId, buyerMemberId: memberId },
    });
    const menu = (await createTextMenu(actor, other.id, { rawText: 'A - 1000' })).menu!;
    const token = issueToken(actor).accessToken;
    const request = () =>
      new Request('http://localhost/plans', { headers: { authorization: 'Bearer ' + token } });
    const old = new Date('2020-01-01T00:00:00Z');
    const reset = async () => {
      await db.plan.update({ where: { id: other.id }, data: { updatedAt: old } });
      await db.menu.update({ where: { id: menu.id }, data: { updatedAt: old } });
    };
    const verify = async () => {
      const result = await getPlan(request(), { params: Promise.resolve({ planId: other.id }) });
      const detail = await result.json();
      expect(new Date(detail.lastActivityAt).getTime()).toBeGreaterThan(old.getTime());
      expect(detail.lastActivityAt).toBe(
        (await db.menu.findUniqueOrThrow({ where: { id: menu.id } })).updatedAt.toISOString(),
      );
      const response = await listPlans(request(), { params: Promise.resolve({ groupId }) });
      expect((await response.json()).plans[0].id).toBe(other.id);
    };
    await reset();
    const item = await addItem(actor, other.id, menu.id, { name: 'B', basePrice: 1000 });
    await verify();
    await reset();
    await updateItem(actor, other.id, menu.id, item.id, { basePrice: 2000 });
    await verify();
    await reset();
    await deleteItem(actor, other.id, menu.id, item.id);
    await verify();
  });

  it('uses all non-superseded bills across independent revision chains and requires full coverage', async () => {
    const plan = await db.plan.create({
      data: { groupId, title: 'Receipt coverage', createdByMemberId: memberId, buyerMemberId: memberId },
    });
    const menu = (await createTextMenu(actor, plan.id, { rawText: 'A - 1000' })).menu!;
    const order = await db.order.create({
      data: {
        planId: plan.id,
        version: 1,
        status: 'CONFIRMED',
        processingStatus: 'READY',
        confirmedByMemberId: memberId,
        confirmedAt: new Date(),
        orderMenus: { create: { menuId: menu.id } },
        items: { create: { memberId, itemName: 'A', quantity: 2, unitPrice: 1000n } },
      },
      include: { items: true },
    });
    const common = { planId: plan.id, orderId: order.id, paidByMemberId: memberId, sourceType: 'MANUAL' };
    const line = (status: string) => ({
      itemName: 'A',
      quantity: 1,
      unitPrice: 1000n,
      totalAmount: 1000n,
      matches: {
        create: {
          orderItemId: order.items[0].id,
          memberId,
          matchedQuantity: 1,
          allocatedAmount: 1000n,
          status,
        },
      },
    });
    const previous = await db.bill.create({
      data: { ...common, status: 'SUPERSEDED', items: { create: line('CONFIRMED') } },
    });
    await db.bill.create({
      data: {
        ...common,
        previousBillId: previous.id,
        version: 2,
        status: 'CONFIRMED',
        confirmedByMemberId: memberId,
        confirmedAt: new Date(),
        items: { create: line('CONFIRMED') },
      },
    });
    const draft = await db.bill.create({ data: { ...common, items: { create: line('PROPOSED') } } });
    const token = issueToken(actor).accessToken;
    const request = () =>
      new Request('http://localhost/plans', { headers: { authorization: 'Bearer ' + token } });
    const context = { params: Promise.resolve({ planId: plan.id }) };
    expect(await (await getPlan(request(), context)).json()).toMatchObject({
      stage: 'BILL_ADDED',
      coverage: { ordered: 2, purchased: 1, remaining: 1 },
    });
    const listed = await listPlans(request(), { params: Promise.resolve({ groupId }) });
    expect((await listed.json()).plans).toContainEqual(
      expect.objectContaining({ id: plan.id, stage: 'BILL_ADDED' }),
    );
    await db.bill.update({
      where: { id: draft.id },
      data: { status: 'CONFIRMED', confirmedByMemberId: memberId, confirmedAt: new Date() },
    });
    expect(await (await getPlan(request(), context)).json()).toMatchObject({
      stage: 'BILL_ADDED',
      coverage: { ordered: 2, purchased: 1, remaining: 1 },
    });
    await db.billItemMatch.updateMany({
      where: { billItem: { billId: draft.id } },
      data: { status: 'CONFIRMED' },
    });
    expect(await (await getPlan(request(), context)).json()).toMatchObject({
      stage: 'BILL_CONFIRMED',
      coverage: { ordered: 2, purchased: 2, remaining: 0 },
    });
  });

  it('accepts multipart image upload with JWT, verifies bytes and allows extraction', async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const context = { params: Promise.resolve({ planId }) };
    const request = (token?: string, mime = 'image/jpeg', data = bytes) => {
      const body = new FormData();
      body.append('image', new Blob([data], { type: mime }), 'menu.jpg');
      return new Request('http://localhost/upload', {
        method: 'POST',
        headers: token ? { authorization: 'Bearer ' + token } : {},
        body,
      });
    };
    const token = issueToken(actor).accessToken;
    const before = await db.planMenuImage.count({ where: { planId } });
    expect((await postImage(request(), context)).status).toBe(401);
    expect((await postImage(request(issueToken(outsider).accessToken), context)).status).toBe(403);
    expect((await postImage(request(token, 'text/plain'), context)).status).toBe(400);
    expect((await postImage(request(token, 'image/png'), context)).status).toBe(400);
    expect(await db.planMenuImage.count({ where: { planId } })).toBe(before);

    const response = await postImage(request(token), context);
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const result = await response.json();
    expect(Object.keys(result).sort()).toEqual(['contentUrl', 'imageId']);
    expect((await getMenuImage(actor, planId, result.imageId)).bytes).toEqual(Buffer.from(bytes));
    const extraction = await postExtract(
      new Request('http://localhost/extract', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ imageIds: [result.imageId] }),
      }),
      context,
    );
    expect(extraction.status).toBe(201);
    const extracted = await extraction.json();
    expect(extracted.menu.processingStatus).toBe('READY');
    expect(extracted.menu.itemCount).toBe(1);
    expect(extracted.menu.itemCount).toBe(extracted.menu.items.length);
    const listed = await getMenus(
      new Request('http://localhost/menus', { headers: { authorization: 'Bearer ' + token } }),
      context,
    );
    expect(listed.status).toBe(200);
    expect((await listed.json()).menus).toContainEqual(extracted.menu);
  });

  it('persists a large extracted menu and its size options in one atomic transaction', async () => {
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const intent = await startImageUpload(actor, planId, {
      contentType: 'image/jpeg',
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
    await uploadLocalImage(
      actor,
      planId,
      intent.imageId,
      new Request('http://localhost/upload', { method: 'PUT', body: new Uint8Array(bytes) }),
    );
    const items = Array.from({ length: 31 }, (_, index) => ({
      name: 'Món ' + index,
      description: null,
      basePrice: 29000,
      isAvailable: true,
      options:
        index < 18
          ? [0, 10000, 16000].map((additionalPrice, i) => ({
              optionType: 'SIZE' as const,
              name: ['Nhỏ', 'Vừa', 'Lớn'][i],
              additionalPrice,
              isAvailable: true,
            }))
          : [],
    }));
    const reader = vi.spyOn(menuAI, 'readMenu').mockResolvedValueOnce({
      provider: 'mock',
      merchantName: 'Large menu fixture',
      items,
    });
    try {
      const result = await extractMenu(actor, planId, { imageIds: [intent.imageId] });
      expect(result.menu.processingStatus).toBe('READY');
      expect(result.menu.itemCount).toBe(31);
      expect(result.menu.items.flatMap((item) => item.options)).toHaveLength(54);
      expect(await db.menuItem.count({ where: { menuId: result.menu.id } })).toBe(31);
      expect(await db.menuItemOption.count({ where: { menuItem: { menuId: result.menu.id } } })).toBe(54);
      for (const item of result.menu.items) {
        expect(item.options.every((option) => option.menuItemId === item.id)).toBe(true);
      }
    } finally {
      reader.mockRestore();
    }
  });

  it('reclaims only expired missing upload intents and keeps uploaded images', async () => {
    const testPlan = await db.plan.create({
      data: { groupId, title: 'Upload quota', createdByMemberId: memberId, buyerMemberId: memberId },
    });
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const input = {
      contentType: 'image/jpeg',
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
    try {
      const uploaded = await startImageUpload(actor, testPlan.id, input);
      await uploadLocalImage(
        actor,
        testPlan.id,
        uploaded.imageId,
        new Request('http://localhost/upload', { method: 'PUT', body: new Uint8Array(bytes) }),
      );
      const abandoned = await startImageUpload(actor, testPlan.id, input);
      const old = new Date(Date.now() - 2 * 60 * 60_000);
      await db.planMenuImage.updateMany({ where: { planId: testPlan.id }, data: { createdAt: old } });
      await expect(
        uploadLocalImage(
          actor,
          testPlan.id,
          abandoned.imageId,
          new Request('http://localhost/upload', { method: 'PUT', body: new Uint8Array(bytes) }),
        ),
      ).rejects.toMatchObject({ status: 409 });
      for (let i = 0; i < 18; i++) await startImageUpload(actor, testPlan.id, input);
      await startImageUpload(actor, testPlan.id, input);
      expect(await db.planMenuImage.count({ where: { planId: testPlan.id } })).toBe(20);
      expect(await db.planMenuImage.findUnique({ where: { id: abandoned.imageId } })).toBeNull();
      expect((await getMenuImage(actor, testPlan.id, uploaded.imageId)).bytes).toEqual(bytes);
      await expect(startImageUpload(actor, testPlan.id, input)).rejects.toMatchObject({ status: 409 });
    } finally {
      await rm('.uploads/menus/' + testPlan.id, { recursive: true, force: true });
    }
  });

  it('allows retry after old failed extractions but limits recent attempts', async () => {
    const testPlan = await db.plan.create({
      data: { groupId, title: 'Retry quota', createdByMemberId: memberId, buyerMemberId: memberId },
    });
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    try {
      const intent = await startImageUpload(actor, testPlan.id, {
        contentType: 'image/jpeg',
        size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
      await uploadLocalImage(
        actor,
        testPlan.id,
        intent.imageId,
        new Request('http://localhost/upload', { method: 'PUT', body: new Uint8Array(bytes) }),
      );
      const failed = {
        planId: testPlan.id,
        uploadedByMemberId: memberId,
        sourceType: 'IMAGE',
        processingStatus: 'FAILED',
      };
      await db.menu.createMany({
        data: Array.from({ length: 20 }, () => ({
          ...failed,
          createdAt: new Date(Date.now() - 25 * 60 * 60_000),
        })),
      });
      const result = await extractMenu(actor, testPlan.id, { imageIds: [intent.imageId] });
      expect(result.menu.processingStatus).toBe('READY');
      await db.menu.createMany({ data: Array.from({ length: 19 }, () => failed) });
      await expect(extractMenu(actor, testPlan.id, { imageIds: [intent.imageId] })).rejects.toMatchObject({
        status: 429,
        code: 'extraction_limit',
      });
    } finally {
      await rm('.uploads/menus/' + testPlan.id, { recursive: true, force: true });
    }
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
    expect(result.menu.itemCount).toBe(1);
    expect(result.menu.items[0].options).toHaveLength(2);
    await expect(extractMenu(actor, planId, { imageIds: [randomUUID()] })).rejects.toMatchObject({
      status: 404,
    });
  });

  it('uses every ready menu in a plan, without writing during preview or crossing plan boundaries', async () => {
    const group = await db.group.create({ data: { name: 'Multi-menu test', createdById: actor } });
    const buyer = await db.groupMember.create({
      data: { groupId: group.id, userId: actor, role: 'OWNER' },
    });
    const other = await db.groupMember.create({ data: { groupId: group.id, userId: outsider } });
    const plan = await db.plan.create({
      data: {
        groupId: group.id,
        title: 'Two menus',
        buyerMemberId: buyer.id,
        createdByMemberId: buyer.id,
      },
    });
    const first = (await createTextMenu(actor, plan.id, { rawText: 'Trà - 45000' })).menu!;
    const second = (await createTextMenu(actor, plan.id, { rawText: 'Bánh - 19000' })).menu!;
    const pending = await db.menu.create({
      data: { planId: plan.id, uploadedByMemberId: buyer.id, sourceType: 'TEXT' },
    });
    await db.menuItem.create({ data: { menuId: pending.id, name: 'Pending', basePrice: 1000n } });
    const foreign = (await createTextMenu(actor, planId, { rawText: 'Ngoài plan - 1000' })).menu!;
    const menuIds = [first.id, second.id].sort();
    vi.stubEnv('AI_ORDER_TEST_MODE', 'true');
    try {
      const response = await postGenerate(
        new Request('http://localhost/api/test', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + issueToken(actor).accessToken },
        }),
        { params: Promise.resolve({ planId: plan.id }) },
      );
      expect(response.status).toBe(200);
      const preview = await response.json();
      expect(preview).toMatchObject({ menuIds, persisted: false, subtotal: '64000' });
      expect(preview.lines.map((line: { menuItemId: string }) => line.menuItemId).sort()).toEqual(
        [first.items[0].id, second.items[0].id].sort(),
      );
      expect(await db.order.count({ where: { planId: plan.id } })).toBe(0);
      expect(await db.planMessage.count({ where: { planId: plan.id } })).toBe(0);
      await expect(generateOrder(outsider, plan.id)).rejects.toMatchObject({ code: 'buyer_required' });
    } finally {
      vi.stubEnv('AI_ORDER_TEST_MODE', 'false');
    }

    const draft = await db.order.create({
      data: {
        planId: plan.id,
        version: 1,
        processingStatus: 'READY',
        orderMenus: { create: menuIds.map((menuId) => ({ menuId })) },
      },
    });
    const line = { memberId: other.id, quantity: 1, optionIds: [] };
    await addOrderItem(actor, plan.id, draft.id, { ...line, menuItemId: first.items[0].id });
    const updated = await addOrderItem(actor, plan.id, draft.id, { ...line, menuItemId: second.items[0].id });
    expect(updated).toMatchObject({ menuIds, subtotal: '64000' });
    await expect(
      addOrderItem(actor, plan.id, draft.id, { ...line, menuItemId: foreign.items[0].id }),
    ).rejects.toMatchObject({ status: 400 });
    await createTextMenu(actor, plan.id, { rawText: 'Menu mới - 5000' });
    await expect(
      confirmOrder(actor, plan.id, draft.id, { expectedRevision: updated.revision }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('replaces text atomically, invalidates drafts, and preserves historical order items', async () => {
    const plan = await db.plan.create({
      data: { groupId, title: 'Replace text', createdByMemberId: memberId, buyerMemberId: memberId },
    });
    const original = (await createTextMenu(actor, plan.id, { rawText: 'Trà - 35000' })).menu!;
    const draft = await db.order.create({
      data: {
        planId: plan.id,
        version: 1,
        processingStatus: 'READY',
        orderMenus: { create: { menuId: original.id } },
      },
    });
    await db.bill.create({
      data: {
        planId: plan.id,
        orderId: draft.id,
        paidByMemberId: memberId,
        sourceType: 'MANUAL',
        status: 'DISCARDED',
      },
    });
    const confirmed = await db.order.create({
      data: {
        planId: plan.id,
        version: 2,
        status: 'CONFIRMED',
        processingStatus: 'READY',
        confirmedByMemberId: memberId,
        confirmedAt: new Date(),
        orderMenus: { create: { menuId: original.id } },
        items: {
          create: {
            memberId,
            menuItemId: original.items[0].id,
            itemName: 'Trà',
            quantity: 1,
            unitPrice: 35000n,
          },
        },
      },
    });
    const invalid = await replaceTextMenu(actor, plan.id, original.id, {
      rawText: 'Bánh - 10000\nSai',
      expectedUpdatedAt: original.updatedAt.toISOString(),
    });
    expect(invalid.menu).toBeNull();
    expect((await db.menuItem.findUniqueOrThrow({ where: { id: original.items[0].id } })).isAvailable).toBe(
      true,
    );
    const updated = await replaceTextMenu(actor, plan.id, original.id, {
      rawText: 'Bánh - 10000',
      expectedUpdatedAt: original.updatedAt.toISOString(),
    });
    expect(updated.menu?.items.filter((item) => item.isAvailable)).toMatchObject([
      { name: 'Bánh', basePrice: '10000' },
    ]);
    expect((await db.order.findUniqueOrThrow({ where: { id: draft.id } })).processingStatus).toBe('PENDING');
    expect(await db.orderItem.findFirstOrThrow({ where: { orderId: confirmed.id } })).toMatchObject({
      itemName: 'Trà',
      unitPrice: 35000n,
    });
    await expect(
      replaceTextMenu(actor, plan.id, original.id, {
        rawText: 'Khác - 10000',
        expectedUpdatedAt: original.updatedAt.toISOString(),
      }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      replaceTextMenu(outsider, plan.id, original.id, {
        rawText: 'Khác - 10000',
        expectedUpdatedAt: updated.menu!.updatedAt.toISOString(),
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('associates the new photo with the replaced menu after extraction', async () => {
    const plan = await db.plan.create({
      data: { groupId, title: 'Replace image', createdByMemberId: memberId, buyerMemberId: memberId },
    });
    const original = (await createTextMenu(actor, plan.id, { rawText: 'Trà - 35000' })).menu!;
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const uploaded = await startImageUpload(actor, plan.id, {
      contentType: 'image/jpeg',
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
    await uploadLocalImage(
      actor,
      plan.id,
      uploaded.imageId,
      new Request('http://localhost/upload', { method: 'PUT', body: new Uint8Array(bytes) }),
    );
    const result = await replaceImageMenu(actor, plan.id, original.id, {
      imageIds: [uploaded.imageId],
      expectedUpdatedAt: original.updatedAt.toISOString(),
    });
    expect(result.menu.id).toBe(original.id);
    expect(result.menu.sourceImageIds).toEqual([uploaded.imageId]);
    expect(result.menu.items.some((item) => item.isAvailable)).toBe(true);
    expect(
      (await listMenus(actor, plan.id)).menus.filter((menu) => menu.processingStatus === 'READY'),
    ).toHaveLength(1);
  });

  it('keeps the image-menu cap when replacing a text menu', async () => {
    const plan = await db.plan.create({
      data: { groupId, title: 'Replacement quota', createdByMemberId: memberId, buyerMemberId: memberId },
    });
    const original = (await createTextMenu(actor, plan.id, { rawText: 'Trà - 35000' })).menu!;
    await db.menu.createMany({
      data: Array.from({ length: 20 }, () => ({
        planId: plan.id,
        uploadedByMemberId: memberId,
        sourceType: 'IMAGE',
        processingStatus: 'READY',
        createdAt: new Date(Date.now() - 2 * 24 * 60 * 60_000),
      })),
    });
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const uploaded = await startImageUpload(actor, plan.id, {
      contentType: 'image/jpeg',
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
    await uploadLocalImage(
      actor,
      plan.id,
      uploaded.imageId,
      new Request('http://localhost/upload', { method: 'PUT', body: new Uint8Array(bytes) }),
    );
    await expect(
      replaceImageMenu(actor, plan.id, original.id, {
        imageIds: [uploaded.imageId],
        expectedUpdatedAt: original.updatedAt.toISOString(),
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await listMenus(actor, plan.id)).menus.find((menu) => menu.id === original.id)?.sourceType).toBe(
      'TEXT',
    );
    const existing = await db.menu.findFirstOrThrow({ where: { planId: plan.id, sourceType: 'IMAGE' } });
    const replaced = await replaceImageMenu(actor, plan.id, existing.id, {
      imageIds: [uploaded.imageId],
      expectedUpdatedAt: existing.updatedAt.toISOString(),
    });
    expect(replaced.menu.id).toBe(existing.id);
    expect(
      await db.menu.count({ where: { planId: plan.id, sourceType: 'IMAGE', processingStatus: 'READY' } }),
    ).toBe(20);
  });
});
