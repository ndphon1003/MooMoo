import { badRequest } from '@/lib/http';
import type { Allocation, Match, Receipt } from './schema';

export const defaultAllocation: Allocation = { method: 'PROPORTIONAL' };

type Weight = { memberId: string; weight: bigint };
type Share = {
  memberId: string;
  itemAmount: bigint;
  discountAmount: bigint;
  feeAmount: bigint;
  finalAmount: bigint;
};

function invalid(message: string): never {
  throw badRequest(message, 'invalid_bill_allocation');
}

// Largest remainder using integer arithmetic and a stable member ID tie-break.
export function allocate(amount: bigint, weights: Weight[]): Map<string, bigint> {
  const total = weights.reduce((sum, row) => sum + row.weight, 0n);
  if (amount < 0n || weights.some((row) => row.weight < 0n) || (amount > 0n && total === 0n)) {
    invalid('Cannot allocate this amount');
  }
  if (total === 0n) return new Map(weights.map((row) => [row.memberId, 0n]));
  const rows = weights.map((row) => ({
    memberId: row.memberId,
    amount: (amount * row.weight) / total,
    remainder: (amount * row.weight) % total,
  }));
  rows.sort((a, b) => {
    if (a.remainder === b.remainder) return a.memberId.localeCompare(b.memberId);
    return a.remainder > b.remainder ? -1 : 1;
  });
  const leftover = amount - rows.reduce((sum, row) => sum + row.amount, 0n);
  for (let i = 0; i < Number(leftover); i++) rows[i].amount += 1n;
  return new Map(rows.map((row) => [row.memberId, row.amount]));
}

export function validateAllocation(receipt: Receipt, allocation: Allocation) {
  const indices = allocation.billIndices;
  if (indices && (new Set(indices).size !== indices.length || indices.some((i) => !receipt.items[i]))) {
    invalid('Invalid or duplicate discount item indices');
  }
  const eligible = receipt.items.reduce((sum, item, i) => {
    return sum + (!indices || indices.includes(i) ? BigInt(item.totalAmount) : 0n);
  }, 0n);
  if (indices && BigInt(receipt.totalDiscount) > eligible) invalid('Discount exceeds selected item amounts');
}

export function billShares(receipt: Receipt, matches: Match[], allocation: Allocation): Share[] {
  validateAllocation(receipt, allocation);
  const gross = new Map<string, bigint>();
  const eligible = new Map<string, bigint>();
  for (const match of matches) {
    const amount = BigInt(receipt.items[match.billIndex].unitPrice) * BigInt(match.quantity);
    gross.set(match.memberId, (gross.get(match.memberId) ?? 0n) + amount);
    if (!allocation.billIndices || allocation.billIndices.includes(match.billIndex)) {
      eligible.set(match.memberId, (eligible.get(match.memberId) ?? 0n) + amount);
    }
  }
  const weights = [...eligible].map(([memberId, weight]) => ({ memberId, weight }));
  const discount = BigInt(receipt.totalDiscount);
  if (discount > weights.reduce((sum, row) => sum + row.weight, 0n)) {
    invalid('Discount exceeds eligible item amounts');
  }
  const equalWeights = weights.filter((row) => row.weight > 0n).map((row) => ({ ...row, weight: 1n }));
  const discountWeights = allocation.method === 'EQUAL' ? equalWeights : weights;
  const discountShares = allocate(discount, discountWeights);
  // Never discount a member more than the selected items they actually bought.
  const excessiveDiscount = weights.some((row) => (discountShares.get(row.memberId) ?? 0n) > row.weight);
  if (excessiveDiscount) {
    invalid('Equal discount exceeds a member’s eligible items; choose proportional allocation');
  }
  const feeWeights = [...gross].map(([memberId, weight]) => ({
    memberId,
    weight: receipt.subtotal === 0 ? 1n : weight,
  }));
  const feeShares = allocate(BigInt(receipt.totalFee), feeWeights);
  const sorted = [...gross].sort(([a], [b]) => a.localeCompare(b));
  const shares = sorted.map(([memberId, itemAmount]) => {
    const discountAmount = discountShares.get(memberId) ?? 0n;
    const feeAmount = feeShares.get(memberId) ?? 0n;
    const finalAmount = itemAmount - discountAmount + feeAmount;
    return { memberId, itemAmount, discountAmount, feeAmount, finalAmount };
  });
  if (
    shares.some((row) => row.finalAmount < 0n) ||
    shares.reduce((sum, row) => sum + row.itemAmount, 0n) !== BigInt(receipt.subtotal) ||
    shares.reduce((sum, row) => sum + row.discountAmount, 0n) !== discount ||
    shares.reduce((sum, row) => sum + row.feeAmount, 0n) !== BigInt(receipt.totalFee) ||
    shares.reduce((sum, row) => sum + row.finalAmount, 0n) !== BigInt(receipt.totalAmount)
  ) {
    invalid('Split totals do not match receipt');
  }
  return shares;
}
