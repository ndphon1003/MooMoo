import { z } from 'zod';
import { badRequest, HttpError } from '@/lib/http';
import { assertCredentialFree } from './credential-guard';

export const uuid = z.string().uuid();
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

export const generationInput = z.object({ menuId: uuid }).strict();
export const resolutionInput = z
  .object({
    menuItemId: uuid.nullable(),
    optionIds: z.array(uuid).max(20).default([]),
    quantity: z.number().int().min(1).max(100).default(1),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

export const outputSchema = z
  .object({
    lines: z
      .array(
        itemInput.extend({
          sources: z.array(source).min(1).max(40),
          isChanged: z.boolean(),
        }),
      )
      .max(200),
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
      .max(100),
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
