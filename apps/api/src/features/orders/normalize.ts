import type { OrderInput } from './ai';

// Repair AI order output only where the input gives one certain answer. Anything else is left
// for the strict schema and validateReview to reject.
// Never invent a member, menu item, option or source.

const NOTE_LIMIT = 500;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function integer(value: unknown): unknown {
  return typeof value === 'string' && /^\d{1,4}$/.test(value.trim()) ? Number(value.trim()) : value;
}

function note(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length > NOTE_LIMIT ? [...trimmed].slice(0, NOTE_LIMIT).join('').trim() : trimmed;
}

function sources(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((source) =>
    isRecord(source) ? { messageId: source.messageId, sourceType: source.sourceType } : source,
  );
}

function line(value: unknown, data: OrderInput): unknown {
  if (!isRecord(value)) return value;
  const lineSources = sources(value.sources);
  const list = Array.isArray(lineSources) ? lineSources.filter(isRecord) : [];
  let memberId = value.memberId;
  if (memberId === undefined || memberId === null) {
    // The sender of the line's own (non-reference) messages, only when they are all the same member.
    const senders = new Set(
      list
        .filter((source) => source.sourceType !== 'REFERENCE')
        .map((source) => data.messages.find((message) => message.id === source.messageId)?.memberId),
    );
    const [only] = [...senders];
    if (senders.size === 1 && only) memberId = only;
  }
  let optionIds = value.optionIds;
  if (optionIds === undefined || optionIds === null) {
    // No options to choose from means the only valid selection is none.
    const item = data.catalog.find((entry) => entry.id === value.menuItemId);
    if (item && item.options.length === 0) optionIds = [];
  }
  const isChanged =
    typeof value.isChanged === 'boolean'
      ? value.isChanged
      : list.length > 0 && Array.isArray(value.sources)
        ? list.some((source) => source.sourceType === 'CHANGE')
        : value.isChanged;
  return {
    memberId,
    menuItemId: value.menuItemId,
    quantity: integer(value.quantity),
    optionIds,
    ...(value.note === undefined ? {} : { note: note(value.note) }),
    sources: lineSources,
    isChanged,
  };
}

function choice(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return {
    memberId: value.memberId,
    sourceMessageId: value.sourceMessageId,
    question: value.question,
    candidateMenuItemIds: value.candidateMenuItemIds ?? [],
  };
}

function coverage(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return {
    messageId: value.messageId,
    disposition: value.disposition,
    relatedMessageId: value.relatedMessageId ?? null,
  };
}

export function normalizeOrderOutput(value: unknown, data: OrderInput, withCoverage = false): unknown {
  if (!isRecord(value)) return value;
  return {
    lines: Array.isArray(value.lines) ? value.lines.map((entry) => line(entry, data)) : value.lines,
    needsChoice: Array.isArray(value.needsChoice) ? value.needsChoice.map(choice) : value.needsChoice,
    ...(!withCoverage || value.coverage === undefined
      ? {}
      : { coverage: Array.isArray(value.coverage) ? value.coverage.map(coverage) : value.coverage }),
  };
}
