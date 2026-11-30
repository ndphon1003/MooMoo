import type { db } from '@/lib/db';

type ReceiptRow = {
  id: string;
  planId: string;
  merchantName: string | null;
  billNumber: string | null;
  purchasedAt?: Date | null;
  imageKey: string | null;
  subtotal: bigint;
  totalDiscount: bigint;
  totalFee: bigint;
  totalAmount: bigint;
  items: { itemName: string; quantity: number; unitPrice: bigint }[];
  previousBillId?: string | null;
};

function normalized(value: string | null) {
  return (value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase('vi')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function checksum(key: string | null) {
  return key?.match(/-([a-f0-9]{64})\.(jpg|png|webp)$/)?.[1];
}

export function receiptFingerprint(bill: ReceiptRow) {
  const quantities = new Map<string, number>();
  for (const item of bill.items) {
    const key = JSON.stringify([normalized(item.itemName), item.unitPrice.toString()]);
    quantities.set(key, (quantities.get(key) ?? 0) + item.quantity);
  }
  const lines = [...quantities].sort(([a], [b]) => a.localeCompare(b));
  const totals = [bill.subtotal, bill.totalDiscount, bill.totalFee, bill.totalAmount].map(String);
  return JSON.stringify([totals, lines]);
}

export function duplicateKind(a: ReceiptRow, b: ReceiptRow) {
  const hash = checksum(a.imageKey);
  if (hash && hash === checksum(b.imageKey)) return 'DEFINITE';
  const merchant = normalized(a.merchantName);
  const number = normalized(a.billNumber);
  const sameMerchant = Boolean(merchant && merchant === normalized(b.merchantName));
  const sameNumber = Boolean(number && number === normalized(b.billNumber));
  const sameIdentity = sameMerchant && sameNumber;
  const distinctDates =
    a.purchasedAt &&
    b.purchasedAt &&
    a.purchasedAt.toISOString().slice(0, 10) !== b.purchasedAt.toISOString().slice(0, 10);
  const exactMerchant = a.merchantName?.toLocaleLowerCase() === b.merchantName?.toLocaleLowerCase();
  const exactNumber = a.billNumber?.toLocaleLowerCase() === b.billNumber?.toLocaleLowerCase();
  if (
    sameIdentity &&
    exactMerchant &&
    exactNumber &&
    a.planId === b.planId &&
    a.purchasedAt &&
    b.purchasedAt &&
    !distinctDates
  ) {
    return 'DEFINITE';
  }
  const sameTotals =
    a.subtotal === b.subtotal &&
    a.totalAmount === b.totalAmount &&
    a.totalDiscount === b.totalDiscount &&
    a.totalFee === b.totalFee;
  if (sameIdentity || receiptFingerprint(a) === receiptFingerprint(b)) return 'SUSPECTED';
  if (sameTotals && (sameMerchant || sameNumber || a.planId === b.planId)) return 'SUSPECTED';
  return null;
}

export async function duplicateReceiptCandidates(
  tx: Pick<typeof db, 'bill'>,
  bill: ReceiptRow,
  groupId: string,
) {
  const hash = checksum(bill.imageKey);
  const sameTotals = {
    subtotal: bill.subtotal,
    totalAmount: bill.totalAmount,
    totalDiscount: bill.totalDiscount,
    totalFee: bill.totalFee,
  };
  const others = await tx.bill.findMany({
    where: {
      // A revision never duplicates the bill it replaces.
      id: { notIn: bill.previousBillId ? [bill.id, bill.previousBillId] : [bill.id] },
      plan: { groupId },
      status: 'CONFIRMED',
      OR: [
        sameTotals,
        ...(hash ? [{ imageKey: { contains: '-' + hash + '.' } }] : []),
        ...(bill.merchantName && bill.billNumber
          ? [{ merchantName: { not: null }, billNumber: { not: null } }]
          : []),
      ],
    },
    select: {
      id: true,
      planId: true,
      merchantName: true,
      billNumber: true,
      purchasedAt: true,
      imageKey: true,
      subtotal: true,
      totalDiscount: true,
      totalFee: true,
      totalAmount: true,
      items: { select: { itemName: true, quantity: true, unitPrice: true } },
    },
    orderBy: { id: 'asc' },
  });
  return others.flatMap((other) => {
    const kind = duplicateKind(bill, other);
    return kind ? [{ id: other.id, planId: other.planId, definite: kind === 'DEFINITE' }] : [];
  });
}
