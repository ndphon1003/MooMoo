import type { Prisma } from '@prisma/client';

export const coverageSelect = {
  id: true,
  memberId: true,
  quantity: true,
  billMatches: {
    where: { status: 'CONFIRMED', billItem: { bill: { status: 'CONFIRMED' } } },
    select: { matchedQuantity: true },
  },
  discrepancies: {
    where: { status: 'RESOLVED', bill: { status: 'CONFIRMED' }, unpurchasedQuantity: { gt: 0 } },
    select: { unpurchasedQuantity: true },
  },
} satisfies Prisma.OrderItemSelect;

type CoverageItem = Prisma.OrderItemGetPayload<{ select: typeof coverageSelect }>;

export function purchaseCoverage(items: CoverageItem[]) {
  let ordered = 0;
  let purchased = 0;
  let unpurchased = 0;
  let remaining = 0;
  for (const item of items) {
    const matched = item.billMatches.reduce((sum, row) => sum + row.matchedQuantity, 0);
    const waived = item.discrepancies.reduce((sum, row) => sum + row.unpurchasedQuantity, 0);
    ordered += item.quantity;
    purchased += matched;
    unpurchased += waived;
    remaining += Math.max(0, item.quantity - matched - waived);
  }
  return { ordered, purchased, unpurchased, remaining };
}
