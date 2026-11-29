import { badRequest } from '@/lib/http';
import type { Match, Receipt, Suggestions } from './schema';

export type ExpectedItem = {
  id: string;
  memberId: string;
  itemName: string;
  menuItemId?: string | null;
  selectedOptions?: { optionType: string; name: string }[];
  unitPrice: bigint;
  quantity: number;
  remaining: number;
};
export type Difference = {
  billIndex: number | null;
  orderItemId: string | null;
  type: 'ITEM' | 'PRICE' | 'QUANTITY' | 'MEMBER' | 'TOTAL';
  expectedValue: string;
  actualValue: string;
};

export function normalized(name: string) {
  return name.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('vi');
}

// Match explicit variant labels without losing the original receipt text.
function label(value: string) {
  return normalized(value).replace(/[()[\],+–—-]/gu, ' ').replace(/\s+/gu, ' ').trim();
}

function optionLabels(option: NonNullable<ExpectedItem['selectedOptions']>[number]) {
  const name = label(option.name);
  if (option.optionType !== 'SIZE') return [name];
  const groups = [
    ['nhỏ', 'nho', 's', 'small'],
    ['vừa', 'vua', 'm', 'medium'],
    ['lớn', 'lon', 'l', 'large'],
  ];
  const group = groups.find((sizes) => sizes.includes(name)) ?? [name];
  return group.flatMap((size) => [size, 'size ' + size]);
}

function optionKey(item: ExpectedItem) {
  return JSON.stringify(
    (item.selectedOptions ?? [])
      .map((option) => [option.optionType, normalized(option.name)])
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  );
}

function variantKey(item: ExpectedItem) {
  return JSON.stringify([item.menuItemId ?? null, normalized(item.itemName), optionKey(item)]);
}

// Consume only printed suffixes, in any order. Do not infer a missing size or topping from price.
function variantSuffix(value: string, item: ExpectedItem) {
  const remaining = [...(item.selectedOptions ?? [])];
  let prefix = label(value);
  while (remaining.length) {
    const choices = remaining
      .flatMap((option, index) => optionLabels(option).map((name) => ({ index, name })))
      .sort((a, b) => b.name.length - a.name.length);
    const match = choices.find(({ name }) => prefix.endsWith(' ' + name));
    if (!match) return null;
    prefix = prefix.slice(0, -match.name.length - 1).trim();
    remaining.splice(match.index, 1);
  }
  return prefix;
}

function samePrintedVariant(item: ExpectedItem, name: string) {
  return variantSuffix(name, item) === label(item.itemName);
}

// AI proposes candidates, never quantities, prices or member assignments.
export function proposeMatches(
  receipt: Receipt,
  order: ExpectedItem[],
  members: Set<string>,
  suggestions: Suggestions = [],
): Match[] {
  const remaining = new Map(order.map((item) => [item.id, item.remaining]));
  const hints = new Map<number, string[]>();
  for (const suggestion of suggestions) {
    if (
      suggestion.billIndex >= receipt.items.length ||
      hints.has(suggestion.billIndex) ||
      new Set(suggestion.orderItemIds).size !== suggestion.orderItemIds.length ||
      suggestion.orderItemIds.some((id) => !remaining.has(id))
    ) {
      throw badRequest('Invalid AI bill references', 'invalid_bill_ai');
    }
    hints.set(suggestion.billIndex, suggestion.orderItemIds);
  }
  const matches: Match[] = [];
  for (const [billIndex, line] of receipt.items.entries()) {
    const available = order.filter((item) => (remaining.get(item.id) ?? 0) > 0 && members.has(item.memberId));
    const exact = order.filter((item) => samePrintedVariant(item, line.itemName));
    const baseOnly = order.filter((item) => label(item.itemName) === label(line.itemName));
    const hinted = order.filter((item) => hints.get(billIndex)?.includes(item.id));
    const hintedNames = new Set(hinted.map((item) => normalized(item.itemName)));
    // Expand hints across equivalent members, but never collapse different configurations.
    // Include exhausted variants when detecting ambiguity so a repeat receipt cannot spill into another size.
    const semantic = order.filter(
      (item) =>
        hintedNames.has(normalized(item.itemName)) &&
        (!(item.selectedOptions ?? []).length || variantSuffix(line.itemName, item) !== null),
    );
    if (baseOnly.some((item) => (item.selectedOptions ?? []).length > 0)) continue;
    const plausible = exact.length ? exact : semantic;
    if (new Set(plausible.map(variantKey)).size !== 1) continue;
    const candidates = available.filter((item) => plausible.some((candidate) => candidate.id === item.id));
    // Never guess which member bought a partial quantity of a shared item.
    const total = candidates.reduce((sum, item) => sum + (remaining.get(item.id) ?? 0), 0);
    if (candidates.length !== 1 && total !== line.quantity) continue;
    let left = line.quantity;
    for (const item of candidates) {
      const quantity = Math.min(left, remaining.get(item.id) ?? 0);
      if (!quantity) continue;
      matches.push({ billIndex, orderItemId: item.id, memberId: item.memberId, quantity });
      remaining.set(item.id, (remaining.get(item.id) ?? 0) - quantity);
      left -= quantity;
    }
  }
  return matches;
}

export function audit(receipt: Receipt, order: ExpectedItem[], members: Set<string>, matches: Match[]) {
  const expected = new Map(order.map((item) => [item.id, item]));
  const usedOrder = new Map<string, number>();
  const usedLine = new Map<number, number>();
  const seen = new Set<string>();
  const differences: Difference[] = [];
  function add(
    type: Difference['type'],
    billIndex: number | null,
    orderItemId: string | null,
    expectedValue: string | number | bigint,
    actualValue: string | number | bigint,
  ) {
    differences.push({
      type,
      billIndex,
      orderItemId,
      expectedValue: String(expectedValue),
      actualValue: String(actualValue),
    });
  }
  for (const match of matches) {
    const line = receipt.items[match.billIndex];
    const item = match.orderItemId ? expected.get(match.orderItemId) : undefined;
    const key = JSON.stringify([match.billIndex, match.orderItemId, match.memberId]);
    if (
      !line ||
      !members.has(match.memberId) ||
      seen.has(key) ||
      (match.orderItemId && (!item || item.memberId !== match.memberId))
    ) {
      throw badRequest('Invalid or duplicate bill assignment', 'invalid_bill_match');
    }
    seen.add(key);
    const lineQuantity = (usedLine.get(match.billIndex) ?? 0) + match.quantity;
    if (lineQuantity > line.quantity) throw badRequest('Bill line is over-allocated', 'invalid_bill_match');
    usedLine.set(match.billIndex, lineQuantity);
    if (item) {
      const quantity = (usedOrder.get(item.id) ?? 0) + match.quantity;
      if (quantity > item.remaining)
        throw badRequest('Order quantity already allocated', 'invalid_bill_match');
      usedOrder.set(item.id, quantity);
      if (item.unitPrice !== BigInt(line.unitPrice))
        add('PRICE', match.billIndex, item.id, item.unitPrice, line.unitPrice);
      if (!samePrintedVariant(item, line.itemName)) {
        const expectedName = [item.itemName, ...(item.selectedOptions ?? []).map((option) => option.name)].join(
          ' - ',
        );
        add('ITEM', match.billIndex, item.id, expectedName, line.itemName);
      }
    } else {
      add('ITEM', match.billIndex, null, 'Not in confirmed order', line.itemName);
    }
  }
  let subtotal = 0n;
  for (const [index, item] of receipt.items.entries()) {
    const amount = BigInt(item.quantity) * BigInt(item.unitPrice);
    subtotal += BigInt(item.totalAmount);
    if (amount !== BigInt(item.totalAmount)) add('TOTAL', index, null, amount, item.totalAmount);
    const allocated = usedLine.get(index) ?? 0;
    if (allocated !== item.quantity) add('MEMBER', index, null, item.quantity, allocated);
  }
  if (subtotal !== BigInt(receipt.subtotal)) add('TOTAL', null, null, subtotal, receipt.subtotal);
  const total = BigInt(receipt.subtotal) - BigInt(receipt.totalDiscount) + BigInt(receipt.totalFee);
  if (total !== BigInt(receipt.totalAmount)) add('TOTAL', null, null, total, receipt.totalAmount);
  for (const item of order) {
    const assigned = usedOrder.get(item.id) ?? 0;
    if (assigned < item.remaining) add('QUANTITY', null, item.id, item.remaining, assigned);
  }
  // Multiple members may receive the same extra item; report that discrepancy once.
  return [...new Map(differences.map((difference) => [JSON.stringify(difference), difference])).values()];
}

export function blocking(difference: Pick<Difference, 'type'>) {
  return difference.type === 'TOTAL' || difference.type === 'MEMBER';
}
