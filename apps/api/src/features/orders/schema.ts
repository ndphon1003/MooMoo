import { z } from 'zod';
import { badRequest, HttpError } from '@/lib/http';
import { assertCredentialFree } from './credential-guard';

export const uuid = z.string().uuid();
export const MAX_ORDER_LINES = 200;
export const MAX_ORDER_AMBIGUITIES = 100;
export const MAX_ORDER_SOURCES = 40;

export function capacityExceeded(): never {
  throw new HttpError(
    422,
    'order_capacity_exceeded',
    'Order exceeds reconciliation capacity; select a shorter history or use a new plan',
  );
}
const source = z
  .object({
    messageId: z.string().min(1).max(80),
    sourceType: z.enum(['REQUEST', 'CHANGE', 'REFERENCE']),
  })
  .strict();

export const itemInput = z
  .object({
    memberId: uuid,
    menuItemId: uuid,
    quantity: z.number().int().min(1).max(100),
    optionIds: z.array(uuid).max(20),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

// Optional for existing clients; new clients reuse the same UUID for every retry.
export const addItemInput = itemInput.extend({ clientRequestId: uuid.optional() });

export const generationInput = z.union([
  z.object({}).strict(),
  z.object({ fromMessageId: uuid, acknowledgeExcludedHistory: z.literal(true) }).strict(),
]);
const resolutionFields = {
  menuItemId: uuid,
  optionIds: z.array(uuid).max(20),
  quantity: z.number().int().min(1).max(100),
  note: z.string().trim().max(500).nullable().optional(),
};
export const resolutionInput = z.union([
  z.discriminatedUnion('action', [
    z.object({ action: z.literal('ADD'), ...resolutionFields }).strict(),
    z.object({ action: z.literal('UPDATE'), targetOrderItemId: uuid, ...resolutionFields }).strict(),
    z.object({ action: z.literal('REMOVE'), targetOrderItemId: uuid }).strict(),
    z.object({ action: z.literal('DISMISS') }).strict(),
  ]),
  // Backward-compatible explicit rejection only. Legacy implicit ADD is unsafe.
  z
    .object({ menuItemId: z.null() })
    .strict()
    .transform(() => ({ action: 'DISMISS' as const })),
]);

export const outputSchema = z
  .object({
    lines: z
      .array(
        itemInput.extend({
          sources: z.array(source).min(1).max(MAX_ORDER_SOURCES),
          isChanged: z.boolean(),
        }),
      )
      .max(MAX_ORDER_LINES),
    needsChoice: z
      .array(
        z
          .object({
            memberId: uuid,
            sourceMessageId: z.string().min(1).max(80),
            question: z.string().min(1).max(500),
            candidateMenuItemIds: z.array(uuid).max(20),
          })
          .strict(),
      )
      .max(MAX_ORDER_AMBIGUITIES),
  })
  .strict();

export type ItemInput = z.infer<typeof itemInput>;
export type Output = z.infer<typeof outputSchema>;

export function input<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw badRequest('Invalid order input');
  assertCredentialFree(result.data);
  return result.data;
}

export function parseOutput(value: unknown): Output {
  assertCredentialFree(value);
  const result = outputSchema.safeParse(value);
  if (!result.success) throw new HttpError(422, 'invalid_ai_output', 'Invalid order AI output');
  return result.data;
}
