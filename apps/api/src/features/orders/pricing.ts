import { badRequest } from '@/lib/http';
import { assertCredentialFree } from './credential-guard';
import type { ItemInput } from './schema';

export type CatalogItem = {
  id: string;
  menuId?: string;
  merchantName?: string | null;
  name: string;
  basePrice: string;
  requiresSize?: boolean;
  options: {
    id: string;
    name: string;
    optionType: string;
    additionalPrice: string;
  }[];
};

export function requiresSize(item: CatalogItem) {
  return item.requiresSize === true || item.options.some((option) => option.optionType === 'SIZE');
}

export function priceItem(line: ItemInput, catalog: CatalogItem[], memberIds: string[]) {
  const item = catalog.find((entry) => entry.id === line.menuItemId);
  if (!item || !memberIds.includes(line.memberId)) throw badRequest('Invalid menu item or member');
  if (new Set(line.optionIds).size !== line.optionIds.length) throw badRequest('Duplicate option');
  const options = line.optionIds.map((id) => {
    const option = item.options.find((entry) => entry.id === id);
    if (!option) throw badRequest('Option does not belong to menu item');
    return option;
  });
  const selectedSizeCount = options.filter((option) => option.optionType === 'SIZE').length;
  if (selectedSizeCount > 1) throw badRequest('Select at most one size');
  if (requiresSize(item) && selectedSizeCount !== 1) {
    throw badRequest('Explicitly select a size for this item', 'order_size_required');
  }
  const unitPrice = options.reduce(
    (sum, option) => sum + BigInt(option.additionalPrice),
    BigInt(item.basePrice),
  );
  if (unitPrice < 0n || unitPrice > 9223372036854775807n) throw badRequest('Invalid unit price');
  assertCredentialFree({ item, line, options });
  return {
    memberId: line.memberId,
    menuItemId: item.id,
    itemName: item.name,
    quantity: line.quantity,
    selectedOptions: options.sort((a, b) => a.id.localeCompare(b.id)),
    unitPrice,
    note: line.note ?? null,
  };
}
