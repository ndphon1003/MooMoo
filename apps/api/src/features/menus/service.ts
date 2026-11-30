import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '@/lib/db';
import { HttpError, badRequest, conflict, notFound } from '@/lib/http';
import {
  IMAGE_UPLOAD_TTL_SECONDS,
  makeImageKey,
  readImageBody,
  readFormImage,
  storage,
  verifyImage,
  type StorageService,
} from '@/lib/storage';
import { requireGroupMember } from '@/features/users';
import { readMenu } from './ai';
import {
  extractSchema,
  itemSchema,
  optionKey,
  parseInput,
  parseText,
  patchSchema,
  textSchema,
  uploadSchema,
  validateItem,
  type MenuItemInput,
} from './schema';

type Tx = Omit<typeof db, '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const includeItems = {
  items: { include: { options: true }, orderBy: { createdAt: 'asc' } },
  sourceImages: { select: { imageId: true } },
} as const;
const MAX_PLAN_IMAGES = 20;
const MAX_READY_IMAGE_MENUS = 20;
const MAX_DAILY_EXTRACTIONS = 20;
// Grace period after the five-minute upload capability expires, including in-flight uploads.
const IMAGE_RECLAIM_AGE_MS = 60 * 60_000;

function validId(id: string) {
  if (!uuid.test(id)) throw notFound('Resource not found');
}

async function access(userId: string, planId: string, client: Tx = db, write = false) {
  validId(planId);
  const plan = await client.plan.findUnique({ where: { id: planId } });
  if (!plan) throw notFound('Plan not found');
  const member = await requireGroupMember(userId, plan.groupId, client);
  if (write && plan.status !== 'ACTIVE') throw conflict('Plan is not active');
  return { plan, member };
}

type TransactionPhase = 'menu_mutation' | 'extract_reserve' | 'extract_persist';

async function transaction<T>(phase: TransactionPhase, fn: (tx: Tx) => Promise<T>) {
  try {
    return await db.$transaction(fn, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 5_000,
      timeout: 20_000,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
      throw conflict('Menu changed concurrently; retry');
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2028') {
      console.warn('[moomoo]', { event: 'menu.db', phase, reason: 'transaction_failed', code: 'P2028' });
      throw new HttpError(503, 'menu_database_busy', 'Menu database transaction failed; retry');
    }
    throw error;
  }
}

function itemData(item: MenuItemInput) {
  validateItem(item);
  return {
    name: item.name,
    description: item.description ?? null,
    basePrice: BigInt(item.basePrice),
    isAvailable: item.isAvailable,
    options: { create: item.options.map((o) => ({ ...o, additionalPrice: BigInt(o.additionalPrice) })) },
  };
}

type ItemRow = Prisma.MenuItemGetPayload<{ include: { options: true } }>;
type MenuRow = Prisma.MenuGetPayload<{ include: typeof includeItems }>;
function publicItem(item: ItemRow) {
  return {
    id: item.id,
    menuId: item.menuId,
    name: item.name,
    description: item.description,
    basePrice: item.basePrice.toString(),
    isAvailable: item.isAvailable,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    options: item.options.map((o) => ({
      id: o.id,
      menuItemId: o.menuItemId,
      optionType: o.optionType,
      name: o.name,
      additionalPrice: o.additionalPrice.toString(),
      isAvailable: o.isAvailable,
    })),
  };
}
function publicMenu(menu: MenuRow) {
  return {
    id: menu.id,
    planId: menu.planId,
    uploadedByMemberId: menu.uploadedByMemberId,
    merchantName: menu.merchantName,
    sourceType: menu.sourceType,
    rawText: menu.rawText,
    processingStatus: menu.processingStatus,
    errorMessage: menu.errorMessage,
    sourceImageIds: menu.sourceImages.map(({ imageId }) => imageId),
    createdAt: menu.createdAt,
    updatedAt: menu.updatedAt,
    itemCount: menu.items.length,
    items: menu.items.map(publicItem),
  };
}

function imageUrl(planId: string, imageId: string) {
  return '/api/plans/' + planId + '/menu-images/' + imageId;
}

export async function listMenus(userId: string, planId: string) {
  await access(userId, planId);
  const [menus, images] = await Promise.all([
    db.menu.findMany({ where: { planId }, include: includeItems, orderBy: { createdAt: 'desc' } }),
    db.planMenuImage.findMany({
      where: { planId },
      orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
    }),
  ]);
  return {
    menus: menus.map(publicMenu),
    images: images.map(({ id, displayOrder, uploadedByMemberId }) => ({
      id,
      displayOrder,
      uploadedByMemberId,
      contentUrl: imageUrl(planId, id),
    })),
  };
}

export async function startImageUpload(userId: string, planId: string, body: unknown) {
  const input = parseInput(uploadSchema, body);
  await access(userId, planId, db, true);
  const id = randomUUID();
  const imageKey = makeImageKey(planId, id, input.contentType, input.size, input.sha256);
  const url = imageUrl(planId, id);
  const driver = storage();
  await reserveImage(userId, planId, id, imageKey, driver);
  let upload;
  try {
    upload = await driver.upload(imageKey, url);
  } catch (error) {
    await db.planMenuImage.deleteMany({ where: { id, planId } });
    throw error;
  }
  return { imageId: id, contentUrl: url, upload };
}

async function reserveImage(
  userId: string,
  planId: string,
  id: string,
  imageKey: string,
  driver: StorageService,
) {
  // Only inspect storage when capacity is exhausted; never do network I/O inside the transaction.
  const cutoff = new Date(Date.now() - IMAGE_RECLAIM_AGE_MS);
  const missingIds: string[] = [];
  if ((await db.planMenuImage.count({ where: { planId } })) >= MAX_PLAN_IMAGES) {
    const candidates = await db.planMenuImage.findMany({
      where: { planId, createdAt: { lt: cutoff } },
      select: { id: true, imageKey: true },
      take: MAX_PLAN_IMAGES,
      orderBy: { createdAt: 'asc' },
    });
    const checks = await Promise.all(
      candidates.map(async (candidate) => {
        try {
          return (await driver.exists(candidate.imageKey)) ? null : candidate.id;
        } catch {
          // Unknown storage state: retain the reservation.
          return null;
        }
      }),
    );
    for (const candidate of checks) if (candidate) missingIds.push(candidate);
  }
  await transaction('menu_mutation', async (tx) => {
    const { member } = await access(userId, planId, tx, true);
    if (missingIds.length) {
      await tx.planMenuImage.deleteMany({
        where: { planId, id: { in: missingIds }, createdAt: { lt: cutoff } },
      });
    }
    const count = await tx.planMenuImage.count({ where: { planId } });
    if (count >= MAX_PLAN_IMAGES) throw conflict('Maximum 20 menu images per plan');
    const last = await tx.planMenuImage.aggregate({ where: { planId }, _max: { displayOrder: true } });
    await tx.planMenuImage.create({
      data: {
        id,
        planId,
        uploadedByMemberId: member.id,
        imageKey,
        displayOrder: (last._max.displayOrder ?? -1) + 1,
      },
    });
  });
}

export async function uploadFormImage(userId: string, planId: string, req: Request) {
  // Authorize before consuming potentially large multipart bodies or calling storage.
  await access(userId, planId, db, true);
  const { bytes, contentType } = await readFormImage(req);
  const input = parseInput(uploadSchema, {
    contentType,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  });
  const id = randomUUID();
  const key = makeImageKey(planId, id, input.contentType, input.size, input.sha256);
  verifyImage(key, bytes);
  const driver = storage();
  await reserveImage(userId, planId, id, key, driver);
  try {
    await driver.write(key, bytes);
  } catch (error) {
    // No upload capability has been returned; release a failed reservation.
    await db.planMenuImage.deleteMany({ where: { id, planId } });
    throw error;
  }
  return { imageId: id, contentUrl: imageUrl(planId, id) };
}

async function findImage(userId: string, planId: string, imageId: string, write = false) {
  validId(imageId);
  const { member } = await access(userId, planId, db, write);
  const image = await db.planMenuImage.findFirst({ where: { id: imageId, planId } });
  if (!image) throw notFound('Menu image not found');
  if (write && image.uploadedByMemberId !== member.id) {
    throw new HttpError(403, 'forbidden', 'Only the uploader can upload this image');
  }
  return image;
}

export async function uploadLocalImage(userId: string, planId: string, imageId: string, req: Request) {
  await findImage(userId, planId, imageId, true);
  const bytes = await readImageBody(req);
  const image = await findImage(userId, planId, imageId, true);
  if (Date.now() - image.createdAt.getTime() >= IMAGE_UPLOAD_TTL_SECONDS * 1000) {
    throw conflict('Image upload intent expired; request a new upload');
  }
  await storage().writeLocal(image.imageKey, bytes);
  return { imageId };
}

export async function getMenuImage(userId: string, planId: string, imageId: string) {
  const image = await findImage(userId, planId, imageId);
  return storage().read(image.imageKey);
}

export async function createTextMenu(userId: string, planId: string, body: unknown) {
  const input = parseInput(textSchema, body);
  await access(userId, planId, db, true);
  const parsed = parseText(input.rawText);
  if (!parsed.items.length) return { menu: null, errors: parsed.errors };
  const menu = await transaction('menu_mutation', async (tx) => {
    const { member } = await access(userId, planId, tx, true);
    return tx.menu.create({
      data: {
        planId,
        uploadedByMemberId: member.id,
        sourceType: 'TEXT',
        rawText: input.rawText,
        merchantName: input.merchantName,
        processingStatus: 'READY',
        items: { create: parsed.items.map(itemData) },
      },
      include: includeItems,
    });
  });
  return { menu: publicMenu(menu), errors: parsed.errors };
}

const replacementTextSchema = textSchema
  .omit({ merchantName: true })
  .extend({ expectedUpdatedAt: z.iso.datetime() });
const replacementImageSchema = extractSchema
  .omit({ merchantName: true })
  .extend({ expectedUpdatedAt: z.iso.datetime() });

async function replaceItems(
  tx: Tx,
  userId: string,
  planId: string,
  menuId: string,
  expectedUpdatedAt: string,
  items: MenuItemInput[],
  source: {
    sourceType: 'TEXT' | 'IMAGE';
    rawText: string | null;
    imageIds: string[];
  },
) {
  const current = await readyMenu(tx, userId, planId, menuId);
  if (current.updatedAt.toISOString() !== expectedUpdatedAt) throw conflict('Menu changed; reload and retry');
  // Keep old catalog rows for confirmed orders, but make them unavailable for future generations.
  await tx.menuItem.updateMany({ where: { menuId, isAvailable: true }, data: { isAvailable: false } });
  for (const item of items) await tx.menuItem.create({ data: { menuId, ...itemData(item) } });
  await tx.menuImageSource.deleteMany({ where: { menuId } });
  if (source.imageIds.length) {
    await tx.menuImageSource.createMany({ data: source.imageIds.map((imageId) => ({ menuId, imageId })) });
  }
  await tx.order.updateMany({
    where: {
      planId,
      status: 'DRAFT',
      processingStatus: { in: ['READY', 'PENDING'] },
      bills: { none: { status: { not: 'DISCARDED' } } },
      orderMenus: { some: { menuId } },
    },
    data: { processingStatus: 'PENDING' },
  });
  return tx.menu.update({
    where: { id: menuId },
    data: {
      sourceType: source.sourceType,
      rawText: source.rawText,
      updatedAt: new Date(),
    },
    include: includeItems,
  });
}

export async function replaceTextMenu(userId: string, planId: string, menuId: string, body: unknown) {
  const input = parseInput(replacementTextSchema, body);
  await access(userId, planId, db, true);
  const parsed = parseText(input.rawText);
  // Never partially replace a previously saved menu.
  if (!parsed.items.length || parsed.errors.length) return { menu: null, errors: parsed.errors };
  const menu = await transaction('menu_mutation', (tx) =>
    replaceItems(tx, userId, planId, menuId, input.expectedUpdatedAt, parsed.items, {
      sourceType: 'TEXT',
      rawText: input.rawText,
      imageIds: [],
    }),
  );
  return { menu: publicMenu(menu), errors: [] };
}

export async function replaceImageMenu(userId: string, planId: string, menuId: string, body: unknown) {
  const input = parseInput(replacementImageSchema, body);
  return extractMenu(userId, planId, input, { menuId, expectedUpdatedAt: input.expectedUpdatedAt });
}

export async function extractMenu(
  userId: string,
  planId: string,
  body: unknown,
  replacement?: { menuId: string; expectedUpdatedAt: string },
) {
  const input = parseInput(
    extractSchema,
    replacement && typeof body === 'object' && body
      ? {
          imageIds: (body as { imageIds: unknown }).imageIds,
          merchantName: (body as { merchantName?: unknown }).merchantName,
        }
      : body,
  );
  await access(userId, planId, db, true);
  if (new Set(input.imageIds).size !== input.imageIds.length) throw badRequest('Duplicate images');
  const images = await db.planMenuImage.findMany({ where: { planId, id: { in: input.imageIds } } });
  if (images.length !== input.imageIds.length) throw notFound('Menu image not found');
  const driver = storage();
  const bytes = await Promise.all(
    input.imageIds.map((id) => driver.read(images.find((i) => i.id === id)!.imageKey)),
  );
  const pending = await transaction('extract_reserve', async (tx) => {
    const { member } = await access(userId, planId, tx, true);
    let replacesReadyImage = false;
    if (replacement) {
      const target = await readyMenu(tx, userId, planId, replacement.menuId);
      if (target.updatedAt.toISOString() !== replacement.expectedUpdatedAt)
        throw conflict('Menu changed; reload and retry');
      replacesReadyImage = target.sourceType === 'IMAGE';
    }
    const cutoff = new Date(Date.now() - 5 * 60_000);
    await tx.menu.updateMany({
      where: { planId, processingStatus: 'PROCESSING', updatedAt: { lt: cutoff } },
      data: { processingStatus: 'FAILED', errorMessage: 'Extraction interrupted' },
    });
    if (await tx.menu.count({ where: { planId, processingStatus: 'PROCESSING' } })) {
      throw conflict('A menu extraction is already running');
    }
    const ready = await tx.menu.count({
      where: { planId, sourceType: 'IMAGE', processingStatus: 'READY' },
    });
    if (ready >= MAX_READY_IMAGE_MENUS && !replacesReadyImage) {
      throw conflict('Maximum 20 extracted menus per plan');
    }
    const recent = await tx.menu.count({
      where: { planId, sourceType: 'IMAGE', createdAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) } },
    });
    if (recent >= MAX_DAILY_EXTRACTIONS) {
      throw new HttpError(429, 'extraction_limit', 'Maximum 20 extraction attempts per plan in 24 hours');
    }
    return tx.menu.create({
      data: {
        planId,
        uploadedByMemberId: member.id,
        sourceType: 'IMAGE',
        merchantName: input.merchantName,
        processingStatus: 'PROCESSING',
        sourceImages: { create: input.imageIds.map((imageId) => ({ imageId })) },
      },
    });
  });
  try {
    const result = await readMenu(bytes);
    // Generate parent IDs before the transaction so items and options can be inserted in bulk.
    const rows = result.items.map((item) => {
      const { options, ...data } = itemData(item);
      const id = randomUUID();
      return {
        item: { ...data, id, menuId: pending.id },
        options: options.create.map((option) => ({ ...option, menuItemId: id })),
      };
    });
    const options = rows.flatMap((row) => row.options);
    const menu = await transaction('extract_persist', async (tx) => {
      await access(userId, planId, tx, true);
      if (replacement) {
        const target = await replaceItems(
          tx,
          userId,
          planId,
          replacement.menuId,
          replacement.expectedUpdatedAt,
          result.items.map((item) => itemSchema.parse(item)),
          {
            sourceType: 'IMAGE',
            rawText: null,
            imageIds: input.imageIds,
          },
        );
        const updated = await tx.menu.updateMany({
          where: { id: pending.id, processingStatus: 'PROCESSING' },
          data: { processingStatus: 'SUPERSEDED' },
        });
        if (!updated.count) throw conflict('Extraction is no longer active');
        return target;
      }
      const updated = await tx.menu.updateMany({
        where: { id: pending.id, processingStatus: 'PROCESSING' },
        data: { processingStatus: 'READY', merchantName: input.merchantName ?? result.merchantName },
      });
      if (!updated.count) throw conflict('Extraction is no longer active');
      await tx.menuItem.createMany({ data: rows.map((row) => row.item) });
      if (options.length) await tx.menuItemOption.createMany({ data: options });
      return tx.menu.findUniqueOrThrow({ where: { id: pending.id }, include: includeItems });
    });
    return { menu: publicMenu(menu), imageIds: input.imageIds, provider: result.provider };
  } catch (error) {
    try {
      await db.menu.updateMany({
        where: { id: pending.id, processingStatus: 'PROCESSING' },
        data: { processingStatus: 'FAILED', errorMessage: 'Extraction failed; retry or enter text' },
      });
    } catch {
      // Preserve the original error. The stale-processing check can recover this row later.
      console.warn('[moomoo]', { event: 'menu.db', phase: 'extract_cleanup', reason: 'cleanup_failed' });
    }
    throw error;
  }
}

async function readyMenu(tx: Tx, userId: string, planId: string, menuId: string) {
  validId(menuId);
  await access(userId, planId, tx, true);
  const menu = await tx.menu.findFirst({ where: { id: menuId, planId } });
  if (!menu) throw notFound('Menu not found');
  if (menu.processingStatus !== 'READY') throw conflict('Menu is not ready');
  return menu;
}

export async function addItem(userId: string, planId: string, menuId: string, body: unknown) {
  const input = parseInput(itemSchema, body);
  return transaction('menu_mutation', async (tx) => {
    await readyMenu(tx, userId, planId, menuId);
    if ((await tx.menuItem.count({ where: { menuId, isAvailable: true } })) >= 100) {
      throw conflict('Maximum 100 available menu items');
    }
    const item = await tx.menuItem.create({
      data: { menuId, ...itemData(input) },
      include: { options: true },
    });
    await tx.menu.update({ where: { id: menuId }, data: { updatedAt: new Date() } });
    return publicItem(item);
  });
}

export async function updateItem(
  userId: string,
  planId: string,
  menuId: string,
  itemId: string,
  body: unknown,
) {
  validId(itemId);
  const patch = parseInput(patchSchema, body);
  if (!Object.keys(patch).length) throw badRequest('No item fields supplied');
  return transaction('menu_mutation', async (tx) => {
    await readyMenu(tx, userId, planId, menuId);
    const item = await tx.menuItem.findFirst({ where: { id: itemId, menuId }, include: { options: true } });
    if (!item) throw notFound('Menu item not found');
    const draftLines = await tx.orderItem.findMany({
      where: {
        menuItemId: itemId,
        order: { planId, status: 'DRAFT', bills: { none: { status: { not: 'DISCARDED' } } } },
      },
    });
    const oldOptions = item.options.map((o) => ({
      optionType: o.optionType as MenuItemInput['options'][number]['optionType'],
      name: o.name,
      additionalPrice: Number(o.additionalPrice),
      isAvailable: o.isAvailable,
    }));
    const merged = validateItem({
      name: patch.name ?? item.name,
      description: patch.description === undefined ? item.description : patch.description,
      basePrice: patch.basePrice ?? Number(item.basePrice),
      isAvailable: patch.isAvailable ?? item.isAvailable,
      options: patch.options ?? oldOptions,
    });
    // Option replacement is a catalog mutation, never a rewrite of a stored selection.
    // Old options remain historical; all affected usable drafts are invalidated instead.
    const delta = BigInt(merged.basePrice) - item.basePrice;
    const invalidate =
      patch.options !== undefined ||
      !merged.isAvailable ||
      draftLines.some((line) => line.unitPrice + delta < 0n);
    const data = itemData(merged);
    if (patch.options) {
      // Retain option IDs referenced by historical order snapshots. Omitted options become unavailable.
      await tx.menuItemOption.updateMany({ where: { menuItemId: itemId }, data: { isAvailable: false } });
      const usedIds = new Set<string>();
      // Active options claim their old IDs before disabled historical duplicates.
      const incoming = [...data.options.create].sort((a, b) => Number(b.isAvailable) - Number(a.isAvailable));
      for (const option of incoming) {
        const matches = item.options.filter((o) => !usedIds.has(o.id) && optionKey(o) === optionKey(option));
        matches.sort((a, b) => Number(b.isAvailable) - Number(a.isAvailable) || a.id.localeCompare(b.id));
        const previous = matches[0];
        if (previous) {
          usedIds.add(previous.id);
          await tx.menuItemOption.update({ where: { id: previous.id }, data: option });
        } else {
          await tx.menuItemOption.create({ data: { menuItemId: itemId, ...option } });
        }
      }
    }
    const updated = await tx.menuItem.update({
      where: { id: itemId },
      data: {
        name: data.name,
        description: data.description,
        basePrice: data.basePrice,
        isAvailable: data.isAvailable,
      },
      include: { options: true },
    });
    if (delta !== 0n || patch.name !== undefined || patch.options || patch.isAvailable !== undefined) {
      const orderIds = [...new Set(draftLines.map((line) => line.orderId))];
      if (invalidate) {
        await tx.order.updateMany({
          where: {
            id: { in: orderIds },
            status: 'DRAFT',
            bills: { none: { status: { not: 'DISCARDED' } } },
            processingStatus: { in: ['READY', 'PENDING'] },
          },
          data: { processingStatus: 'PENDING' },
        });
      } else {
        await tx.orderItem.updateMany({
          where: {
            id: { in: draftLines.map((line) => line.id) },
            order: { status: 'DRAFT', bills: { none: { status: { not: 'DISCARDED' } } } },
          },
          data: { unitPrice: { increment: delta }, itemName: merged.name, isChanged: true },
        });
        // A parent touch also makes repricing visible to Plan polling.
        await tx.order.updateMany({
          where: {
            id: { in: orderIds },
            status: 'DRAFT',
            bills: { none: { status: { not: 'DISCARDED' } } },
            processingStatus: { in: ['READY', 'PENDING'] },
          },
          data: { updatedAt: new Date() },
        });
      }
    }
    await tx.menu.update({ where: { id: menuId }, data: { updatedAt: new Date() } });
    return publicItem(updated);
  });
}

// Keep historical order item references; a removed menu item is unavailable for new orders.
export async function deleteItem(userId: string, planId: string, menuId: string, itemId: string) {
  return updateItem(userId, planId, menuId, itemId, { isAvailable: false });
}
