import { z } from 'zod';
import { HttpError } from '@/lib/http';
import { receiptSchema, type AiReceipt, type Receipt } from './schema';

// Fill only a missing value with a unique, nonnegative integer implied by other fields.
// Never overwrite printed amounts, guess missing items, or use the confirmed order as OCR evidence.
// Receipts in this app are Vietnamese, so a printed time without a zone is Vietnam time.
const VIETNAM_OFFSET = '+07:00';
const withOffset = z.string().datetime({ offset: true });
const localTime = z.string().datetime({ local: true });

// The purchase time is optional evidence. An unreadable value must not reject the whole bill.
function purchaseTime(value: string | null | undefined): string | null | undefined {
  if (value === undefined || value === null) return value;
  const trimmed = value.trim();
  if (withOffset.safeParse(trimmed).success) return trimmed;
  if (localTime.safeParse(trimmed).success) {
    const candidate = (/T\d\d:\d\d$/.test(trimmed) ? trimmed + ':00' : trimmed) + VIETNAM_OFFSET;
    if (withOffset.safeParse(candidate).success) return candidate;
  }
  return null;
}

export function completeReceipt(extracted: AiReceipt): Receipt {
  const items = extracted.items.map((item) => {
    const line = { ...item };
    const { quantity, unitPrice, totalAmount } = line;
    if (quantity === null && unitPrice !== null && unitPrice > 0 && totalAmount !== null) {
      const value = totalAmount / unitPrice;
      if (Number.isInteger(value) && value >= 1 && value <= 1000) line.quantity = value;
    } else if (unitPrice === null && quantity !== null && totalAmount !== null) {
      const value = totalAmount / quantity;
      if (Number.isSafeInteger(value)) line.unitPrice = value;
    } else if (totalAmount === null && quantity !== null && unitPrice !== null) {
      line.totalAmount = quantity * unitPrice;
    }
    return line;
  });
  const receipt = { ...extracted, purchasedAt: purchaseTime(extracted.purchasedAt), items };
  if (receipt.subtotal === null && items.length && items.every((item) => item.totalAmount !== null)) {
    receipt.subtotal = items.reduce((sum, item) => sum + (item.totalAmount ?? 0), 0);
  }
  const { subtotal, totalDiscount, totalFee, totalAmount } = receipt;
  // Exactly one missing total can be inferred from the other three. Two missing
  // adjustments are ambiguous even if their net difference is zero.
  if (subtotal !== null && totalDiscount !== null && totalFee !== null && totalAmount === null) {
    receipt.totalAmount = subtotal - totalDiscount + totalFee;
  } else if (subtotal !== null && totalDiscount !== null && totalFee === null && totalAmount !== null) {
    receipt.totalFee = totalAmount - subtotal + totalDiscount;
  } else if (subtotal !== null && totalDiscount === null && totalFee !== null && totalAmount !== null) {
    receipt.totalDiscount = subtotal + totalFee - totalAmount;
  }
  const parsed = receiptSchema.safeParse(receipt);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.') || 'receipt'))];
    // Paths are schema keys/indices only; never expose OCR text or amounts.
    throw new HttpError(
      422,
      'bill_unreadable',
      'Receipt is incomplete or unsupported; check: ' + fields.slice(0, 12).join(', '),
    );
  }
  return parsed.data;
}
