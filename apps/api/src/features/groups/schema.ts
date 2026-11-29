import { z } from 'zod';
import { badRequest } from '@/lib/http';
import { normalizePhone } from '@/features/users';

/** A group holds the creator plus at most this many invited members at creation time. */
export const MAX_INITIAL_MEMBERS = 49;

const chatText = z.string().normalize().trim().min(1).max(2000);
export const chatId = z.guid();
export const messageInput = z.strictObject({ content: chatText, clientMessageId: chatId.optional() });
export const planInput = z.strictObject({
  title: z.string().normalize().trim().min(1).max(100),
  openingMessage: z.string().normalize().trim().max(2000).nullish(),
  clientRequestId: chatId.optional(),
});
export const consentInput = z.strictObject({ aiConsent: z.boolean() });
export const cancelUnpurchasedInput = z.strictObject({ reviewed: z.literal(true), reason: chatText });
export const completePurchasesInput = cancelUnpurchasedInput.extend({
  expectedRevision: z.string().datetime(),
});

export function parseGroupInput<T>(schema: z.ZodType<T>, body: unknown, message: string): T {
  const result = schema.safeParse(body);
  if (!result.success) throw badRequest(message);
  return result.data;
}

export function createGroupInput(body: Record<string, unknown>) {
  if (Object.keys(body).some((key) => !['name', 'description', 'memberPhoneNumbers'].includes(key))) {
    throw badRequest('Unknown field');
  }
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 100) throw badRequest('Invalid name');

  let description: string | null = null;
  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== 'string' || body.description.trim().length > 255) {
      throw badRequest('Invalid description');
    }
    description = body.description.trim() || null;
  }

  const raw = body.memberPhoneNumbers ?? [];
  if (!Array.isArray(raw)) throw badRequest('memberPhoneNumbers must be a list');
  // Normalize first so 0912… and +84912… count as the same person.
  const memberPhoneNumbers = [...new Set(raw.map(normalizePhone))];
  if (memberPhoneNumbers.length > MAX_INITIAL_MEMBERS) throw badRequest('Too many members');

  return { name, description, memberPhoneNumbers };
}
