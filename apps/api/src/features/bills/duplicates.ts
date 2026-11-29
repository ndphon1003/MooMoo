import type { Prisma } from '@prisma/client';

type ReceiptRow = {
  id: string;
  planId: string;
  merchantName: string | null;
  billNumber: string | null;
  imageKey: string | null;
  subtotal: bigint;
  totalDiscount: bigint;
  totalFee: bigint;
  totalAmount: bigint;
  items: { itemName: string; quantity: number; unitPrice: bigint }[];
};

function normalized(value: string | null) {
  return (value ?? '').normalize('NFKC').toLocaleLowerCase('vi').replace(/[^\p{L}\p{N}]/gu, '');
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
  const sameIdentity = Boolean(merchant && number &&
    merchant === normalized(b.merchantName) && number === normalized(b.billNumber));
  if (sameIdentity && a.planId === b.planId) return 'DEFINITE';
  if (sameIdentity || receiptFingerprint(a) === receiptFingerprint(b)) return 'SUSPECTED';
  return null;
}

export async function duplicateReceiptCandidates(
  tx: Pick<Prisma.TransactionClient, 'bill'>,
  bill: ReceiptRow,
  groupId: string,
) {
  const others = await tx.bill.findMany({
    where: { id: { not: bill.id }, plan: { groupId }, status: 'CONFIRMED' },
    include: { items: true },
    orderBy: { id: 'asc' },
  });
  return others.flatMap((other) => {
    const kind = duplicateKind(bill, other);
    return kind ? [{ id: other.id, planId: other.planId, definite: kind === 'DEFINITE' }] : [];
  });
}
