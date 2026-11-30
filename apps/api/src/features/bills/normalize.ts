// Repair AI bill output only where the value has one certain meaning. Amounts are still
// completed by completeReceipt, and only when the other fields imply one unique value.

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// "45000", "45.000", "45,000đ", "45.000 VND" mean one amount. Fractions or other units are left as is.
export function money(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const match = /^(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:đ|₫|vnd|vnđ)?$/i.exec(value.trim());
  return match ? Number(match[1].replace(/[.,]/g, '')) : value;
}

function count(value: unknown): unknown {
  return typeof value === 'string' && /^\d{1,4}$/.test(value.trim()) ? Number(value.trim()) : value;
}

// A bad shop name or bill number is optional metadata, so it becomes null instead of failing the bill.
function label(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFC').trim();
  return text && text.length <= 200 ? text : null;
}

const pad = (value: string) => value.padStart(2, '0');

// Accept a printed date and time. A date with no time stays null: never make up a time.
export function purchaseTimeText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return text;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (iso) {
    const [, y, m, d, h, min, s] = iso;
    return `${y}-${pad(m)}-${pad(d)}T${pad(h)}:${min}:${s ?? '00'}`;
  }
  // Vietnamese receipts print day first: 24/01/2025 14:37 or 14:37 24/01/2025.
  const dayFirst =
    /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text) ??
    (() => {
      const timeFirst = /^(\d{1,2}):(\d{2})(?::(\d{2}))?[ ,]+(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
      return timeFirst
        ? ([
            timeFirst[0],
            timeFirst[4],
            timeFirst[5],
            timeFirst[6],
            timeFirst[1],
            timeFirst[2],
            timeFirst[3],
          ] as const)
        : null;
    })();
  if (dayFirst) {
    const [, d, m, y, h, min, s] = dayFirst;
    return `${y}-${pad(m)}-${pad(d)}T${pad(h)}:${min}:${s ?? '00'}`;
  }
  return null;
}

// Receipts print discounts as "-20.000đ"; the schema stores the discount as a positive amount.
function discount(value: unknown): unknown {
  if (typeof value === 'number' && Number.isInteger(value) && value < 0) return -value;
  if (typeof value === 'string' && value.trim().startsWith('-')) {
    const parsed = money(value.trim().slice(1));
    return typeof parsed === 'number' ? parsed : value;
  }
  return value;
}

export function normalizeReceiptOutput(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const amount = (key: string) => (value[key] === undefined ? null : money(value[key]));
  return {
    merchantName: label(value.merchantName),
    billNumber: label(value.billNumber),
    ...(value.purchasedAt === undefined ? {} : { purchasedAt: purchaseTimeText(value.purchasedAt) }),
    subtotal: amount('subtotal'),
    totalDiscount: discount(amount('totalDiscount')),
    totalFee: amount('totalFee'),
    totalAmount: amount('totalAmount'),
    items: Array.isArray(value.items)
      ? value.items.map((item) =>
          isRecord(item)
            ? {
                itemName: typeof item.itemName === 'string' ? item.itemName : null,
                quantity: item.quantity === undefined ? null : count(item.quantity),
                unitPrice: item.unitPrice === undefined ? null : money(item.unitPrice),
                totalAmount: item.totalAmount === undefined ? null : money(item.totalAmount),
              }
            : item,
        )
      : value.items,
  };
}

// A suggestion without order items says nothing: drop it so that receipt line stays unmatched.
export function normalizeSuggestions(value: unknown): unknown {
  if (!isRecord(value) || !Array.isArray(value.suggestions)) return value;
  return {
    suggestions: value.suggestions
      .filter(
        (entry) => !isRecord(entry) || (Array.isArray(entry.orderItemIds) && entry.orderItemIds.length > 0),
      )
      .map((entry) =>
        isRecord(entry) ? { billIndex: count(entry.billIndex), orderItemIds: entry.orderItemIds } : entry,
      ),
  };
}
