import { z } from 'zod';
import { badRequest } from '@/lib/http';

export const uuid = z.string().uuid();
const name = z.string().trim().normalize('NFC').min(1).max(200);
const money = z.number().int().min(0).max(100_000_000_000);
export const receiptSchema = z.strictObject({
  merchantName: name.nullable(),
  billNumber: name.nullable(),
  purchasedAt: z.string().datetime({ offset: true }).nullable().optional(),
  subtotal: money,
  totalDiscount: money,
  totalFee: money,
  totalAmount: money,
  items: z
    .array(
      z.strictObject({
        itemName: name,
        quantity: z.number().int().min(1).max(1000),
        unitPrice: money,
        totalAmount: money,
      }),
    )
    .min(1)
    .max(100),
});
export type Receipt = z.infer<typeof receiptSchema>;

// The model can report unreadable fields honestly. Only a complete receipt can be persisted.
// Models often print the receipt's wall-clock time without a zone; completeReceipt normalizes it.
export const aiReceiptSchema = receiptSchema.extend({
  purchasedAt: z.string().max(64).nullable().optional(),
  subtotal: money.nullable(),
  totalDiscount: money.nullable(),
  totalFee: money.nullable(),
  totalAmount: money.nullable(),
  items: z
    .array(
      z.strictObject({
        itemName: name.nullable(),
        quantity: z.number().int().min(1).max(1000).nullable(),
        unitPrice: money.nullable(),
        totalAmount: money.nullable(),
      }),
    )
    .max(100),
});
export type AiReceipt = z.infer<typeof aiReceiptSchema>;

const matchSchema = z.strictObject({
  billIndex: z.number().int().min(0).max(99),
  orderItemId: uuid.nullable(),
  memberId: uuid,
  quantity: z.number().int().min(1).max(1000),
});
export type Match = z.infer<typeof matchSchema>;
const matches = z.array(matchSchema).max(1000);
const allocationSchema = z.strictObject({
  method: z.enum(['PROPORTIONAL', 'EQUAL']),
  // Omit indices to apply the discount to the whole bill.
  billIndices: z.array(z.number().int().min(0).max(99)).min(1).max(100).optional(),
  discounts: z
    .array(
      z.strictObject({
        amount: money.min(1),
        method: z.enum(['PROPORTIONAL', 'EQUAL']),
        billIndices: z.array(z.number().int().min(0).max(99)).min(1).max(100),
      }),
    )
    .min(2)
    .max(100)
    .optional(),
});
export type Allocation = z.infer<typeof allocationSchema>;
export const createSchema = z.strictObject({
  orderId: uuid,
  requestId: uuid,
  receipt: receiptSchema,
  matches: matches.optional(),
  allocation: allocationSchema.optional(),
});
export const editSchema = z.strictObject({
  expectedRevision: z.string().datetime(),
  receipt: receiptSchema,
  matches,
  allocation: allocationSchema.optional(),
});
// DB-04: start a new draft version of a confirmed bill.
export const reviseSchema = z.strictObject({
  expectedRevision: z.string().datetime(),
  requestId: uuid,
});
export const reconcileSchema = z.strictObject({
  expectedRevision: z.string().datetime(),
  overwrite: z.literal(true).optional(),
  allocation: allocationSchema.optional(),
});
export const confirmSchema = z.strictObject({
  expectedRevision: z.string().datetime(),
  reviewed: z.literal(true),
  duplicateReview: z.strictObject({ ids: z.array(uuid).min(1).max(1000), reason: name }).optional(),
  resolutions: z
    .array(
      z.strictObject({
        discrepancyId: uuid,
        reason: z.string().trim().min(1).max(500),
        notPurchased: z.literal(true).optional(),
      }),
    )
    .max(2000),
});
export const suggestionsSchema = z.strictObject({
  suggestions: z
    .array(
      z.strictObject({
        billIndex: z.number().int().min(0).max(99),
        orderItemIds: z.array(uuid).min(1).max(100),
      }),
    )
    .max(100),
});
export type Suggestions = z.infer<typeof suggestionsSchema>['suggestions'];

export function input<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw badRequest('Invalid bill input', 'invalid_bill_input');
  return parsed.data;
}
