/**
 * SP-03: why each member pays what they pay. Built only from the rows stored with a split
 * (bill_split_details) plus the bill's items and adjustments, so it never recomputes money.
 * Amounts are integer VND strings; a discount line is negative. The lines add up to the share.
 */

type Money = bigint;
type ItemRow = {
  id: string;
  itemName: string;
  unitPrice: Money;
  matches: { id: string; matchedQuantity: number }[];
};
type AdjustmentRow = {
  id: string;
  type: string;
  name: string;
  voucherCode: string | null;
  amount: Money;
  allocationMethod: string;
  items: { billItemId: string }[];
};
type DetailRow = {
  type: string;
  amount: Money;
  explanation: string | null;
  billItemMatchId: string | null;
  adjustmentId: string | null;
};
type SplitRow = { memberId: string; finalAmount: Money; details: DetailRow[] };
export type ExplainableBill = { items: ItemRow[]; adjustments: AdjustmentRow[]; splits: SplitRow[] };

export type ExplanationLine =
  | {
      type: 'ITEM';
      billItemId: string | null;
      name: string;
      quantity: number;
      unitPrice: string | null;
      amount: string;
    }
  | {
      type: 'DISCOUNT' | 'FEE';
      adjustmentId: string | null;
      name: string;
      voucherCode: string | null;
      /** The whole voucher or fee on the bill, positive. */
      adjustmentAmount: string | null;
      method: string | null;
      /** How many bill items a selected voucher applies to; null when it applies to all. */
      itemCount: number | null;
      amount: string;
    };
export type SplitExplanation = { lines: ExplanationLine[]; total: string; matchesShare: boolean };

const order = ['ITEM', 'DISCOUNT', 'FEE'];
const rank = (type: string) => (order.includes(type) ? order.indexOf(type) : order.length);

export function explainSplit(bill: ExplainableBill, split: SplitRow): SplitExplanation {
  const matches = new Map(
    bill.items.flatMap((item) => item.matches.map((match) => [match.id, { item, match }] as const)),
  );
  const adjustments = new Map(bill.adjustments.map((adjustment) => [adjustment.id, adjustment]));
  const sorted = split.details
    .map((detail, index) => ({ detail, index }))
    .sort((a, b) => rank(a.detail.type) - rank(b.detail.type) || a.index - b.index)
    .map(({ detail }) => detail);
  let total = 0n;
  const lines = sorted.map((detail): ExplanationLine => {
    if (detail.type === 'ITEM') {
      total += detail.amount;
      const found = detail.billItemMatchId ? matches.get(detail.billItemMatchId) : undefined;
      return {
        type: 'ITEM',
        billItemId: found?.item.id ?? null,
        name: found?.item.itemName ?? detail.explanation ?? 'Item',
        quantity: found?.match.matchedQuantity ?? 1,
        unitPrice: found ? found.item.unitPrice.toString() : null,
        amount: detail.amount.toString(),
      };
    }
    const signed = detail.type === 'DISCOUNT' ? -detail.amount : detail.amount;
    total += signed;
    const adjustment = detail.adjustmentId ? adjustments.get(detail.adjustmentId) : undefined;
    const itemCount = adjustment?.items.length ? adjustment.items.length : null;
    return {
      type: detail.type === 'DISCOUNT' ? 'DISCOUNT' : 'FEE',
      adjustmentId: adjustment?.id ?? null,
      name: adjustment?.name ?? detail.explanation ?? detail.type,
      voucherCode: adjustment?.voucherCode ?? null,
      adjustmentAmount: adjustment ? adjustment.amount.toString() : null,
      method: adjustment?.allocationMethod ?? null,
      itemCount: itemCount !== null && itemCount < bill.items.length ? itemCount : null,
      amount: signed.toString(),
    };
  });
  return { lines, total: total.toString(), matchesShare: total === split.finalAmount };
}
