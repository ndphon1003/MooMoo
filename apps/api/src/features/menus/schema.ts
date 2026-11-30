import { z } from 'zod';
import { badRequest } from '@/lib/http';

export const MAX_IMAGE_BYTES = 3_500_000;
export const MAX_IMAGES = 5;
export const MAX_ITEMS = 100;
export const mimeTypes = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type ImageMime = (typeof mimeTypes)[number];

const money = z.number().int().min(0).max(1_000_000_000);
// NFC unifies equivalent Vietnamese diacritics; never strip accents or change brand spelling.
const normalizedText = z
  .string()
  .normalize('NFC')
  .overwrite((value) => value.replace(/\s+/gu, ' ').trim());
export const name = normalizedText.min(1).max(200);
const description = normalizedText.max(1000).nullable();
const option = z.strictObject({
  optionType: z.enum(['SIZE', 'TOPPING', 'CUSTOMIZATION']),
  name,
  additionalPrice: z.number().int().min(-1_000_000_000).max(1_000_000_000),
  isAvailable: z.boolean().default(true),
});
export const itemSchema = z.strictObject({
  name,
  description: description.optional(),
  basePrice: money,
  isAvailable: z.boolean().default(true),
  options: z.array(option).max(30).default([]),
});
export type MenuItemInput = z.infer<typeof itemSchema>;

const merchantName = name.nullable().optional();
export const textSchema = z.strictObject({ merchantName, rawText: z.string().min(1).max(20_000) });
export const uploadSchema = z.strictObject({
  contentType: z.enum(mimeTypes),
  size: z.number().int().min(1).max(MAX_IMAGE_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export const extractSchema = z.strictObject({
  merchantName,
  imageIds: z.array(z.string().uuid()).min(1).max(MAX_IMAGES),
});
export const patchSchema = z.strictObject({
  name: name.optional(),
  description: description.optional(),
  basePrice: money.optional(),
  isAvailable: z.boolean().optional(),
  options: z.array(option).max(30).optional(),
});

export const aiOutputSchema = z.strictObject({
  merchantName: name.nullable(),
  items: z
    .array(
      z.strictObject({
        name,
        description,
        basePrice: money,
        options: z
          .array(
            z.strictObject({
              optionType: z.enum(['SIZE', 'TOPPING', 'CUSTOMIZATION']),
              name,
              additionalPrice: z.number().int().min(-1_000_000_000).max(1_000_000_000),
            }),
          )
          .max(30),
      }),
    )
    .max(MAX_ITEMS),
});

export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw badRequest('Invalid menu input');
  return result.data;
}

export function optionKey(option: { optionType: string; name: string }) {
  const name = option.name.normalize('NFC').replace(/\s+/gu, ' ').trim().toLocaleLowerCase('vi');
  return option.optionType + ':' + name;
}

export function validateItem(item: MenuItemInput): MenuItemInput {
  if (item.options.some((o) => o.isAvailable && item.basePrice + o.additionalPrice < 0)) {
    throw badRequest('An option makes the item price negative');
  }
  const names = item.options.filter((o) => o.isAvailable).map(optionKey);
  if (new Set(names).size !== names.length) throw badRequest('Duplicate menu option');
  return item;
}

function parseVnd(raw: string): number | null {
  const match = /^(\d+(?:[.,]\d{3})*)(?:\s*(k|đ|₫|vnd))?$/i.exec(raw.trim());
  if (!match) return null;
  const n = Number(match[1].replace(/[.,]/g, '')) * (match[2]?.toLowerCase() === 'k' ? 1000 : 1);
  return money.safeParse(n).success ? n : null;
}

export function parseText(raw: string) {
  const items: MenuItemInput[] = [];
  const errors: { line: number; text: string; reason: string }[] = [];
  for (const [index, line] of raw.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const match = /^(.+?)\s*[-–—:]\s*(.+)$/.exec(line.trim());
    const parsed = match ? parseVnd(match[2]) : null;
    const item = itemSchema.safeParse({ name: match?.[1], basePrice: parsed });
    if (!item.success || items.length >= MAX_ITEMS) {
      errors.push({ line: index + 1, text: line, reason: 'Use Tên món - giá (VND); maximum 100 items' });
    } else {
      items.push(item.data);
    }
  }
  return { items, errors };
}
