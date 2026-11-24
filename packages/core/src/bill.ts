import { allocate, assertVnd, MoneyError, sum, type Vnd } from './money';

export type MemberId = string;

export interface BillLine {
  id: string;
  /** Price printed on the bill for this line (all units together). */
  amount: Vnd;
  /** Who had it. `weight` is how many portions each person had (default 1). */
  sharedBy: { memberId: MemberId; weight?: number }[];
}

export interface BillAdjustment {
  id: string;
  /** `discount` lowers the bill (vouchers, promotions); `fee` raises it (shipping, service, VAT). */
  kind: 'discount' | 'fee';
  amount: Vnd;
  /** Lines it applies to. Empty or omitted = the whole bill. */
  lineIds?: string[];
  /** `by_price`: in proportion to what each person had on those lines. `equal`: same for each of those people. */
  split: 'by_price' | 'equal';
}

export interface Bill {
  lines: BillLine[];
  adjustments?: BillAdjustment[];
  /** What the payer actually paid. Must equal lines − discounts + fees. */
  paidTotal: Vnd;
}

export interface MemberShare {
  memberId: MemberId;
  /** What they had, before adjustments. */
  subtotal: Vnd;
  discount: Vnd;
  fee: Vnd;
  /** What they owe for this bill: subtotal − discount + fee. */
  total: Vnd;
}

/**
 * Work out what each person owes for one bill. Deterministic, whole đồng only,
 * and the shares always add up to exactly what was paid.
 */
export function billShares(bill: Bill): MemberShare[] {
  const lines = bill.lines;
  const adjustments = bill.adjustments ?? [];
  assertVnd(bill.paidTotal, 'paidTotal');

  const lineIds = new Set<string>();
  for (const line of lines) {
    assertVnd(line.amount, `line ${line.id} amount`);
    if (line.amount < 0) throw new MoneyError(`line ${line.id} has a negative amount`);
    if (lineIds.has(line.id)) throw new MoneyError(`duplicate line id ${line.id}`);
    lineIds.add(line.id);
    if (line.sharedBy.length === 0) throw new MoneyError(`nobody is assigned to line ${line.id}`);
  }

  // Members in first-seen order, so results are stable.
  const members: MemberId[] = [];
  for (const line of lines)
    for (const s of line.sharedBy) if (!members.includes(s.memberId)) members.push(s.memberId);
  const idx = new Map(members.map((m, i) => [m, i]));

  // perLine[lineId][memberIndex] = that member's part of the line price.
  const perLine = new Map<string, Vnd[]>();
  for (const line of lines) {
    const weights = members.map(() => 0);
    for (const s of line.sharedBy) weights[idx.get(s.memberId)!]! += s.weight ?? 1;
    perLine.set(line.id, allocate(line.amount, weights));
  }
  const subtotal = members.map((_, i) => sum(lines.map((l) => perLine.get(l.id)![i]!)));
  const discount = members.map(() => 0);
  const fee = members.map(() => 0);

  for (const adj of adjustments) {
    assertVnd(adj.amount, `adjustment ${adj.id} amount`);
    if (adj.amount < 0) throw new MoneyError(`adjustment ${adj.id} must not be negative; use kind instead`);
    const target = adj.lineIds?.length ? adj.lineIds : lines.map((l) => l.id);
    for (const id of target)
      if (!lineIds.has(id)) throw new MoneyError(`adjustment ${adj.id} refers to unknown line ${id}`);

    const onTarget = members.map((_, i) => sum(target.map((id) => perLine.get(id)![i]!)));
    const targetTotal = sum(onTarget);
    if (adj.kind === 'discount' && adj.amount > targetTotal) {
      throw new MoneyError(
        `discount ${adj.id} (${adj.amount}) is more than the lines it applies to (${targetTotal})`,
      );
    }
    const involved = members.map((_, i) =>
      target.some((id) => lines.find((l) => l.id === id)!.sharedBy.some((s) => idx.get(s.memberId) === i)),
    );
    const weights = adj.split === 'by_price' ? onTarget : involved.map((yes) => (yes ? 1 : 0));
    const parts = allocate(adj.amount, weights);

    if (adj.kind === 'discount') {
      // An equal split can hand someone more discount than they spent on those lines. Cap it at
      // what they spent and pass the excess to the others, so nobody ends up being paid to eat.
      const capped = capDiscount(parts, onTarget);
      capped.forEach((p, i) => (discount[i]! += p));
    } else {
      parts.forEach((p, i) => (fee[i]! += p));
    }
  }

  const shares = members.map((memberId, i) => ({
    memberId,
    subtotal: subtotal[i]!,
    discount: discount[i]!,
    fee: fee[i]!,
    total: subtotal[i]! - discount[i]! + fee[i]!,
  }));

  const computed = sum(shares.map((s) => s.total));
  if (computed !== bill.paidTotal) {
    throw new MoneyError(
      `the bill doesn't add up: lines − discounts + fees = ${computed}, but ${bill.paidTotal} was paid`,
    );
  }
  return shares;
}

function capDiscount(parts: Vnd[], limits: Vnd[]): Vnd[] {
  const out = parts.map((p, i) => Math.min(p, limits[i]!));
  let excess = sum(parts) - sum(out);
  while (excess > 0) {
    const room = out.map((p, i) => limits[i]! - p);
    const extra = allocate(excess, room);
    extra.forEach((e, i) => (out[i]! += e));
    excess = 0; // allocate() hands out exactly `excess`, and room covers it because discount ≤ target total.
  }
  return out;
}
