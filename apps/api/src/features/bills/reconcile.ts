import { badRequest } from '@/lib/http';
import type { Allocation, Match, Receipt, Suggestions } from './schema';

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
  const clean = normalized(value).replace(/[()[\],+–—-]/gu, ' ');
  return clean.replace(/\s+/gu, ' ').trim();
}

function optionLabels(option: NonNullable<ExpectedItem['selectedOptions']>[number]) {
  const name = label(option.name);
  if (option.optionType !== 'SIZE') return [name];
  const groups = [
    ['nhỏ', 'nho', 's', 'small'],
    ['vừa', 'vua', 'm', 'medium'],
    ['lớn', 'lon', 'l', 'large'],
  ];
  // Menus often print the cup volume with the size ("Vừa 16oz") while bills print only "Vừa".
  const word = name.replace(/\s*\d+(?:[.,]\d+)?\s*(?:oz|ml)$/u, '').trim();
  const group = groups.find((sizes) => sizes.includes(word)) ?? [name];
  const labels = group.flatMap((size) => [size, 'size ' + size]);
  return word !== name ? [name, ...labels] : labels;
}

function optionKey(item: ExpectedItem) {
  const options = (item.selectedOptions ?? []).map((option) => [option.optionType, normalized(option.name)]);
  options.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return JSON.stringify(options);
}

function variantKey(item: ExpectedItem) {
  return JSON.stringify([item.menuItemId ?? null, normalized(item.itemName), optionKey(item)]);
}

// Consume only printed suffixes, in any order. Do not infer a missing size or topping from price.
function variantSuffix(value: string, item: ExpectedItem) {
  const remaining = [...(item.selectedOptions ?? [])];
  let prefix = label(value);
  while (remaining.length) {
    const choices = remaining.flatMap((option, index) => {
      return optionLabels(option).map((name) => ({ index, name }));
    });
    choices.sort((a, b) => b.name.length - a.name.length);
    const match = choices.find(({ name }) => prefix.endsWith(' ' + name));
    if (!match) return null;
    prefix = prefix.slice(0, -match.name.length - 1).trim();
    remaining.splice(match.index, 1);
  }
  return prefix;
}

// Spacing is the only difference forgiven: "Phin Di Hạnh Nhân" on the bill is "PhinDi Hạnh Nhân" on the menu.
function samePrintedVariant(item: ExpectedItem, name: string) {
  const printed = variantSuffix(name, item);
  return printed !== null && printed.replace(/ /gu, '') === label(item.itemName).replace(/ /gu, '');
}

// Development-only stand-in for the model. Production must use its own proposed IDs.
export function mockSuggestions(receipt: Receipt, order: ExpectedItem[]): Suggestions {
  return receipt.items.flatMap((line, billIndex) => {
    const orderItemIds = order
      .filter((item) => item.remaining > 0 && samePrintedVariant(item, line.itemName))
      .map((item) => item.id);
    return orderItemIds.length ? [{ billIndex, orderItemIds }] : [];
  });
}

// AI proposes candidates, never quantities, prices or member assignments.
export function proposeMatches(
  receipt: Receipt,
  order: ExpectedItem[],
  members: Set<string>,
  suggestions: Suggestions,
  allocation?: Allocation,
): Match[] {
  const remaining = new Map(order.map((item) => [item.id, item.remaining]));
  const hints = new Map<number, string[]>();
  for (const suggestion of suggestions) {
    const active = order.filter((item) => item.remaining > 0 && members.has(item.memberId));
    const validIds = new Set(active.map((item) => item.id));
    const invalidIds = suggestion.orderItemIds.some((id) => !validIds.has(id));
    if (
      suggestion.billIndex >= receipt.items.length ||
      hints.has(suggestion.billIndex) ||
      new Set(suggestion.orderItemIds).size !== suggestion.orderItemIds.length ||
      invalidIds
    ) {
      throw badRequest('Invalid AI bill references', 'invalid_bill_ai');
    }
    hints.set(suggestion.billIndex, suggestion.orderItemIds);
  }
  const matches: Match[] = [];
  const groups = new Map<string, { variant: string; indices: number[] }>();
  for (const [billIndex, line] of receipt.items.entries()) {
    const ids = hints.get(billIndex);
    if (!ids) continue;
    const hinted = order.filter((item) => ids.includes(item.id));
    const keys = new Set(hinted.map(variantKey));
    if (keys.size !== 1) continue;
    const exact = order.filter((item) => samePrintedVariant(item, line.itemName));
    const baseOnly = order.filter((item) => label(item.itemName) === label(line.itemName));
    if (baseOnly.some((item) => (item.selectedOptions ?? []).length > 0)) continue;
    if (exact.length && exact.some((item) => !keys.has(variantKey(item)))) continue;
    if (hinted.some((item) => variantSuffix(line.itemName, item) === null)) continue;
    const variant = [...keys][0];
    const eligible = allocation?.discounts
      ? allocation.discounts.map((part) => part.billIndices.includes(billIndex))
      : !allocation?.billIndices || allocation.billIndices.includes(billIndex);
    const key = JSON.stringify([variant, label(line.itemName), line.unitPrice, eligible]);
    const group = groups.get(key) ?? { variant, indices: [] };
    group.indices.push(billIndex);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const candidates = order.filter((item) => {
      const available = (remaining.get(item.id) ?? 0) > 0;
      return group.variant === variantKey(item) && available && members.has(item.memberId);
    });
    const total = candidates.reduce((sum, item) => sum + (remaining.get(item.id) ?? 0), 0);
    const requested = group.indices.reduce((sum, index) => sum + receipt.items[index].quantity, 0);
    // Equal printed lines with the same discount eligibility are interchangeable.
    // A partial shared purchase must still be assigned explicitly.
    if (candidates.length !== 1 && total !== requested) continue;
    for (const billIndex of group.indices) {
      let left = receipt.items[billIndex].quantity;
      for (const item of candidates) {
        const quantity = Math.min(left, remaining.get(item.id) ?? 0);
        if (!quantity) continue;
        matches.push({ billIndex, orderItemId: item.id, memberId: item.memberId, quantity });
        remaining.set(item.id, (remaining.get(item.id) ?? 0) - quantity);
        left -= quantity;
      }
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
      if (quantity > item.remaining) {
        throw badRequest('Order quantity already allocated', 'invalid_bill_match');
      }
      usedOrder.set(item.id, quantity);
      if (item.unitPrice !== BigInt(line.unitPrice)) {
        add('PRICE', match.billIndex, item.id, item.unitPrice, line.unitPrice);
      }
      if (!samePrintedVariant(item, line.itemName)) {
        const options = (item.selectedOptions ?? []).map((option) => option.name);
        const expectedName = [item.itemName, ...options].join(' - ');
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
  if (receipt.totalDiscount > receipt.subtotal) {
    add('TOTAL', null, null, 'Discount at most ' + receipt.subtotal, receipt.totalDiscount);
  }
  const total = BigInt(receipt.subtotal) - BigInt(receipt.totalDiscount) + BigInt(receipt.totalFee);
  if (total !== BigInt(receipt.totalAmount)) add('TOTAL', null, null, total, receipt.totalAmount);
  for (const item of order) {
    const assigned = usedOrder.get(item.id) ?? 0;
    if (assigned < item.remaining) add('QUANTITY', null, item.id, item.remaining, assigned);
  }
  // Multiple members may receive the same extra item; report that discrepancy once.
  const unique = new Map(differences.map((difference) => [JSON.stringify(difference), difference]));
  return [...unique.values()];
}

export function blocking(difference: Pick<Difference, 'type'>) {
  return difference.type === 'TOTAL' || difference.type === 'MEMBER';
}
