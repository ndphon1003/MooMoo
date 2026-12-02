import { HttpError } from '@/lib/http';
import type { OrderInput, Message } from './ai';
import { requiresSize, type CatalogItem } from './pricing';
import {
  capacityExceeded,
  MAX_ORDER_AMBIGUITIES,
  MAX_ORDER_LINES,
  MAX_ORDER_SOURCES,
  parseFinalOutput,
  type Output,
} from './schema';

// High precision only: retain the AI review for language outside these restricted patterns.
export function normalizeName(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

type Size = 's' | 'm' | 'l';
type Request = { name: string; quantity: number; size?: Size; addition: boolean };
type Line = Output['lines'][number];

// Shared narrow grammar for review coverage and deterministic reconstruction.
// A quantity can be explicit even when it is outside the supported order bounds.
const requestPrefix =
  /^(cho (?:minh|toi|to|em)(?: them)?|them(?: cho (?:minh|toi|to|em))?|(?:minh|toi|to|em) (?:lay|goi|dat|them)|lay|goi|dat) /;
const quantityWords: Record<string, number> = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6 };
const quantityItem =
  /^(\d+|mot|hai|ba|bon|nam|sau) (?:ly |coc |phan |cai |chen |to |dia |suat |chai |lon |hop |goi )?(.+)$/;

export function isExplicitAddition(content: string) {
  const text = normalizeName(content);
  const prefix = requestPrefix.exec(text);
  if (!prefix) return false;
  const remainder = text.slice(prefix[0].length);
  // "Cho mình biết/hỏi..." is not an order; a numbered request or explicit
  // ordering verb is evidence even if no catalog item can be resolved.
  return (
    /^(?:\d+|mot|hai|ba|bon|nam|sau|giong)(?: |$)/.test(remainder) ||
    /\b(?:them|lay|goi|dat)\b/.test(prefix[1])
  );
}

function parseQuantityItem(body: string) {
  const match = quantityItem.exec(body);
  if (!match) return;
  const quantity = quantityWords[match[1]] ?? Number(match[1]);
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) return;
  return { quantity, body: match[2] };
}

function simpleRequest(message: Message, catalog: CatalogItem[]): Request | undefined {
  const text = normalizeName(message.content);
  const prefix = requestPrefix.exec(text);
  if (!prefix || !isExplicitAddition(message.content)) return;
  const remainder = text.slice(prefix[0].length);
  const request = parseQuantityItem(remainder);
  const body = (request?.body ?? remainder).replace(/(?: (?:nua|nha|nhe|cho minh|cho toi))+$/g, '');
  if (/\b(?:va|hoac|doi|bo|huy|khong|it|nhieu|them|bot)\b/.test(body)) return;
  const size = /(?: size)? ([sml])$/.exec(body);
  const name = size ? body.slice(0, size.index) : body;
  if (!name) return;
  // An explicit "thêm <dish>" can mean one item, but only if the catalog grounds
  // the complete name. Do not apply this to vague quantities or conversational text.
  if (!request && (!prefix[1].includes('them') || !candidates(catalog, name).length)) return;
  return {
    name,
    quantity: request?.quantity ?? 1,
    size: size?.[1] as Size | undefined,
    addition: prefix[1].includes('them'),
  };
}

function candidates(catalog: CatalogItem[], raw: string) {
  // Category-qualified labels such as "bánh mì que patê" may appear as just "Patê" in the menu.
  const name = normalizeName(raw);
  // Only an explicit, exact merchant qualifier may narrow same-name catalog entries.
  const qualified = /^(.+?) (?:o|tai|cua) (.+)$/.exec(name);
  if (qualified) {
    const merchant = catalog.filter(
      (item) => item.merchantName && normalizeName(item.merchantName) === qualified[2],
    );
    if (merchant.length) return candidates(merchant, qualified[1]);
  }
  const compact = (s: string) => normalizeName(s).replace(/ /g, '');
  const exact = catalog.filter((item) => compact(item.name) === compact(name));
  const short = name.replace(/^banh mi que /, '');
  if (short !== name) {
    if (exact.length) return exact;
    const matches = catalog.filter((item) => normalizeName(item.name) === short);
    if (matches.length) return matches;
  } else {
    // Reverse the existing category alias. Keep every matching product so a
    // short name shared across multiple menus/variants remains ambiguous.
    const aliases = catalog.filter((item) => {
      const full = normalizeName(item.name);
      return full.startsWith('banh mi que ') && full.slice('banh mi que '.length) === name;
    });
    if (aliases.length) return [...exact, ...aliases];
  }
  if (exact.length) return exact;
  if (compact(name).length < 5) return [];
  // Require a prefix ending at a catalog word boundary, allowing PhinDi / Phin Di spacing.
  return catalog.filter((item) => {
    const words = normalizeName(item.name).split(' ');
    return words.some((_, i) => compact(words.slice(0, i + 1).join(' ')) === compact(name));
  });
}

function copyRequest(message: Message, members: OrderInput['members']) {
  const text = normalizeName(message.content);
  const match = /^(?:minh|toi|to|em) giong (.+?)(?: nhung size ([sml]))?(?: nha| nhe)?$/.exec(text);
  if (!match) return;
  const matches = members.filter(
    (member) => member.id !== message.memberId && normalizeName(member.name) === match[1],
  );
  if (matches.length !== 1) return;
  return { memberId: matches[0].id, size: match[2] as Size | undefined };
}

function nonOrder(message: Message) {
  const text = normalizeName(message.content);
  return /^(?:moi nguoi uong gi(?: minh dang o quan ne)?|(?:tam )?may gio moi nguoi ve|chao moi nguoi|cam on)$/.test(
    text,
  );
}

function sizeIds(item: CatalogItem, size: Size | undefined) {
  const labels = { s: /^(?:size )?(s|nho)( |$)/, m: /^(?:size )?(m|vua)( |$)/, l: /^(?:size )?(l|lon)( |$)/ };
  const options = item.options.filter((option) => option.optionType === 'SIZE');
  if (!size) return requiresSize(item) ? undefined : [];
  const matches = options.filter((option) => labels[size].test(normalizeName(option.name)));
  return matches.length === 1 ? [matches[0].id] : undefined;
}

function ownSources(line: Line) {
  return line.sources.filter((source) => source.sourceType !== 'REFERENCE');
}

function sizeChange(message: Message): Size | undefined {
  const text = normalizeName(message.content);
  const match =
    /^(?:a )?(?:thoi )?(?:doi|sua|chuyen) (?:cua (?:toi|minh|to|em) )?(?:thanh |sang |len |xuong )?size (s|m|l|nho|vua|lon)(?: nha| nhe| di)?$/.exec(
      text,
    );
  if (!match) return;
  if (match[1] === 's' || match[1] === 'nho') return 's';
  if (match[1] === 'm' || match[1] === 'vua') return 'm';
  return 'l';
}

// Only repair a standalone, explicit size change when the final reviewed order identifies
// exactly one size-bearing item of this sender from earlier requests. Never create an item.
function reconcileSizeChanges(data: OrderInput, output: Output) {
  const index = new Map(data.messages.map((message, i) => [message.id, i]));
  const catalog = new Map(data.catalog.map((item) => [item.id, item]));
  for (const [i, message] of data.messages.entries()) {
    const size = sizeChange(message);
    if (!size) continue;
    // A subsequent substantive turn may cancel or supersede this request.
    if (data.messages.slice(i + 1).some((entry) => entry.memberId === message.memberId && !nonOrder(entry))) {
      continue;
    }
    const own = output.lines.filter((line) => line.memberId === message.memberId);
    const earlier = own.filter((line) =>
      ownSources(line).some(
        (source) => source.sourceType === 'REQUEST' && (index.get(source.messageId) ?? i) < i,
      ),
    );
    const sized = earlier.filter((line) =>
      catalog.get(line.menuItemId)?.options.some((option) => option.optionType === 'SIZE'),
    );
    const choices = output.needsChoice.filter((entry) => entry.sourceMessageId === message.id);
    const otherChoice = output.needsChoice.some(
      (entry) => entry.memberId === message.memberId && entry.sourceMessageId !== message.id,
    );
    const linked = own.filter((line) => ownSources(line).some((source) => source.messageId === message.id));
    const target = sized.length === 1 ? sized[0] : undefined;
    const item = target && catalog.get(target.menuItemId);
    const selected = item && sizeIds(item, size);
    const safe =
      target &&
      item &&
      selected &&
      !otherChoice &&
      target.quantity === 1 &&
      own.every((line) => earlier.includes(line)) &&
      linked.every((line) => line === target) &&
      (!linked.length || linked.length === 1) &&
      target.sources.every((source) => (index.get(source.messageId) ?? i + 1) <= i) &&
      (target.sources.some((source) => source.messageId === message.id) ||
        target.sources.length < MAX_ORDER_SOURCES);
    if (safe && target && item && selected) {
      const nonSize = target.optionIds.filter((id) =>
        item.options.some((option) => option.id === id && option.optionType !== 'SIZE'),
      );
      target.optionIds = [...nonSize, ...selected];
      target.sources = target.sources.filter((source) => source.messageId !== message.id);
      target.sources.push({ messageId: message.id, sourceType: 'CHANGE' });
      target.isChanged = true;
      output.needsChoice = output.needsChoice.filter((entry) => entry.sourceMessageId !== message.id);
      continue;
    }
    // Coverage may have marked the message as handled despite not identifying a target.
    // Keep confirmation mandatory, rather than silently pricing the old size as final.
    if (!choices.length) {
      if (output.needsChoice.length >= MAX_ORDER_AMBIGUITIES) capacityExceeded();
      output.needsChoice.push({
        memberId: message.memberId,
        sourceMessageId: message.id,
        question: 'Vui lòng xác nhận món cần đổi sang size ' + size.toUpperCase() + '.',
        candidateMenuItemIds: [...new Set(sized.map((line) => line.menuItemId))].slice(0, 20),
      });
    }
  }
}

// Conservative request-level audit: split explicit compound requests independently of the model.
type Clause = { text: string; quantity?: number; name?: string; size?: Size; copy?: boolean };

function requestClauses(content: string): Clause[] {
  const parts = content.split(/[,;\n]|\s+và\s+|\s+với\s+/iu).map((part) => normalizeName(part));
  const clauses: Clause[] = [];
  for (const text of parts) {
    if (/^(?:cho (?:minh|toi|to|em)|(?:minh|toi|to|em)) giong\b/.test(text)) {
      clauses.push({ text, copy: true });
      continue;
    }
    const body = text
      .replace(
        /^(?:(?:cho (?:minh|toi|to|em)|(?:minh|toi|to|em) (?:lay|goi|dat|them)|them(?: cho (?:minh|toi|to|em))?|lay|goi|dat) )+/,
        '',
      )
      .replace(/^(?:them )/, '')
      .replace(/(?: (?:nua|nha|nhe|cho minh|cho toi))+$/g, '');
    const request = parseQuantityItem(body);
    if (!request) continue;
    const { quantity } = request;
    const sizeMatch = /(?: size)? (s|m|l|nho|vua|lon)$/.exec(request.body);
    const label = sizeMatch?.[1];
    const size =
      label === 's' || label === 'nho'
        ? 's'
        : label === 'm' || label === 'vua'
          ? 'm'
          : label
            ? 'l'
            : undefined;
    const name = sizeMatch ? request.body.slice(0, sizeMatch.index) : request.body;
    if (name) clauses.push({ text, quantity, name, size });
  }
  return clauses;
}

// Do not conflate Vietnamese words such as "bò" (beef) with "bỏ" (cancel).
function hasCancelVerb(content: string) {
  return /(?:^|[^\p{L}\p{N}])(?:bỏ|bo|hủy|huỷ|huy|không lấy|khong lay|không gọi|khong goi)(?=$|[^\p{L}\p{N}])/u.test(
    content.normalize('NFC').toLocaleLowerCase('vi'),
  );
}

function startsOrder(text: string) {
  return /^(?:cho (?:minh|toi|to|em)|(?:minh|toi|to|em) (?:lay|goi|dat|them|giong)|them|lay|goi|dat|\d{1,3})(?: |$)/.test(
    text,
  );
}

export function classifyAction(content: string): 'ADD' | 'UPDATE' | 'REMOVE' | 'UNKNOWN' {
  const text = normalizeName(content);
  const mutation = compoundChange({ id: '', memberId: '', content, createdAt: '' });
  if (mutation) return mutation.kind === 'CANCEL' || mutation.kind === 'CANCEL_ALL' ? 'REMOVE' : 'UPDATE';
  if (/\b(?:va|roi) (?:them|goi|lay|doi|bo|huy)\b/.test(text)) return 'UNKNOWN';
  if (/^(?:a )?(?:thoi )?(?:doi|sua|chuyen|thay)\b/.test(text)) return 'UPDATE';
  if (
    !startsOrder(text) &&
    hasCancelVerb(content) &&
    /^(?:a )?(?:thoi )?(?:bo|huy|khong lay|khong goi)\b/.test(text)
  )
    return 'REMOVE';
  if (isExplicitAddition(content) || requestClauses(content).length) return 'ADD';
  return 'UNKNOWN';
}

export function ambiguityDetails(
  data: OrderInput,
  entry: Output['needsChoice'][number],
): Record<string, string | number> {
  const message = data.messages.find((value) => value.id === entry.sourceMessageId);
  if (!message) return { actionHint: 'UNKNOWN' };
  const details: Record<string, string | number> = { actionHint: classifyAction(message.content) };
  const change = sizeChange(message);
  if (change) details.size = change.toUpperCase();
  const clauses = requestClauses(message.content).filter((clause) => clause.name);
  const matching = clauses.filter((clause) =>
    candidates(data.catalog, clause.name!).some((item) => entry.candidateMenuItemIds.includes(item.id)),
  );
  const clause = matching.length === 1 ? matching[0] : clauses.length === 1 ? clauses[0] : undefined;
  if (clause?.quantity) details.quantity = clause.quantity;
  if (clause?.size) details.size = clause.size.toUpperCase();
  if (clauses.length === 1) {
    const note = /(?:^|[^\p{L}])(ít đá|không đá|ít đường|không đường)(?=$|[^\p{L}])/iu.exec(message.content);
    if (note) details.note = note[1].toLocaleLowerCase('vi');
  }
  return details;
}

type CompoundChange =
  | { kind: 'REPLACE'; target: string; replacement: string; quantity?: number; size?: Size }
  | { kind: 'QUANTITY'; target: string; quantity: number }
  | { kind: 'CANCEL'; target: string }
  | { kind: 'CANCEL_ALL' };

// Recognize only explicit named changes. No inference from similar-looking item names.
function compoundChange(message: Message): CompoundChange | undefined {
  const text = normalizeName(message.content)
    .replace(/^(?:a )?(?:thoi )?/, '')
    .replace(/(?: nha| nhe| di)$/, '');
  if (startsOrder(text)) return;
  const cancellation = hasCancelVerb(message.content);
  if (cancellation && /^(?:bo|huy|khong lay) (?:het|tat ca)$/.test(text)) return { kind: 'CANCEL_ALL' };
  const quantity =
    /^(?:doi|sua|thay) (?:so luong )?(.+?)(?: tu \d{1,3})? (?:thanh|sang|len|xuong|con) (\d{1,3})(?: (?:ly|coc|phan|cai))?$/.exec(
      text,
    ) ?? /^(.+?) (?:lay|con|thanh) (\d{1,3})(?: (?:ly|coc|phan|cai))?$/.exec(text);
  if (quantity && Number(quantity[2]) >= 1 && Number(quantity[2]) <= 100) {
    return { kind: 'QUANTITY', target: quantity[1], quantity: Number(quantity[2]) };
  }
  const replace = /^(?:doi|sua|chuyen|thay) (.+?) (?:sang|thanh|bang) (.+)$/.exec(text);
  if (replace) {
    const target = replace[1].replace(/^\d{1,3} (?:ly |coc |phan |cai )?/, '');
    const explicit = requestClauses('Cho minh ' + replace[2])[0];
    return {
      kind: 'REPLACE',
      target,
      replacement: explicit?.name ?? replace[2],
      quantity: explicit?.quantity,
      size: explicit?.size,
    };
  }
  if (!cancellation) return;
  // "bỏ X, lấy Y" names both the cancelled item and its replacement: a replacement, not a bare cancel.
  const swap = /^(?:bo|huy|khong lay) (.+?) (?:lay|goi|doi sang|doi qua|thay bang) (.+)$/.exec(text);
  if (swap) {
    const target = swap[1].replace(/^\d{1,3} (?:ly |coc |phan |cai )?/, '');
    const explicit = requestClauses('Cho minh ' + swap[2])[0];
    return {
      kind: 'REPLACE',
      target,
      replacement: explicit?.name ?? swap[2],
      quantity: explicit?.quantity,
      size: explicit?.size,
    };
  }
  const cancel =
    /^(?:bo|huy|khong lay|khong goi) (.+)$/.exec(text) ??
    /^(.+?) (?:bo|huy)(?: nhe| nha| di)?(?: \d+ .+ giu nguyen)?$/.exec(text);
  if (cancel) return { kind: 'CANCEL', target: cancel[1] };
}

function auditCompoundRequests(data: OrderInput, output: Output) {
  const indexes = new Map(data.messages.map((message, i) => [message.id, i]));
  const verifiedCancels = new Set<string>();
  const unresolvedCancels = new Set<string>();
  // Explicit cancel-all covers single, compound and otherwise unparsed earlier requests.
  for (const [index, message] of data.messages.entries()) {
    if (compoundChange(message)?.kind !== 'CANCEL_ALL') continue;
    const prior = (line: Line) =>
      line.memberId === message.memberId &&
      ownSources(line).some((source) => (indexes.get(source.messageId) ?? Infinity) < index);
    const mixed = output.lines.filter(
      (line) =>
        prior(line) && ownSources(line).some((source) => (indexes.get(source.messageId) ?? -1) > index),
    );
    output.lines = output.lines.filter((line) => !prior(line) || mixed.includes(line));
    output.needsChoice = output.needsChoice.filter(
      (entry) =>
        entry.memberId !== message.memberId || (indexes.get(entry.sourceMessageId) ?? index) >= index,
    );
    if (mixed.length) unresolvedCancels.add(message.id);
    else verifiedCancels.add(message.id);
  }
  for (const [index, message] of data.messages.entries()) {
    const clauses = requestClauses(message.content);
    const later = data.messages.slice(index + 1).filter((entry) => entry.memberId === message.memberId);
    // Single named requests need the same cancellation verification. Other single requests
    // retain the existing precise direct/size reconciliation instead of a second language parser.
    const hasCancellation = later.some((entry) => {
      const change = compoundChange(entry);
      return change?.kind === 'CANCEL' || change?.kind === 'CANCEL_ALL';
    });
    if (
      !clauses.length ||
      (clauses.length === 1 && !hasCancellation) ||
      classifyAction(message.content) === 'REMOVE' ||
      classifyAction(message.content) === 'UPDATE'
    )
      continue;
    const originalLines = output.lines.filter(
      (line) =>
        line.memberId === message.memberId &&
        ownSources(line).some((source) => source.messageId === message.id),
    );
    const used = new Set<Line>();
    const missing: {
      clause: Clause;
      ids: string[];
      source: Message;
      changed: boolean;
      originalIds?: string[];
      historyMessageIds?: string[];
      uncertain?: boolean;
      cancelled?: boolean;
    }[] = [];
    // Named requests are matched first so a copy cannot consume an unrelated named line.
    for (const clause of [...clauses].sort((a, b) => Number(Boolean(a.copy)) - Number(Boolean(b.copy)))) {
      let items = clause.name ? candidates(data.catalog, clause.name) : [];
      // Keep the entire replacement lineage, not just the original and final item.
      const historicalIds = new Set(items.map((item) => item.id));
      const historyMessageIds = new Set([message.id]);
      const siblingIds = new Set(
        clauses
          .filter((other) => other !== clause && other.name)
          .flatMap((other) => candidates(data.catalog, other.name!).map((item) => item.id)),
      );
      let quantity = clause.quantity;
      let size = clause.size;
      let source = message;
      let cancelled = false;
      let uncertain = false;
      let competing =
        items.length !== 1 ||
        clauses.some(
          (other) =>
            other !== clause &&
            other.name &&
            candidates(data.catalog, other.name).some((item) => items.some((entry) => entry.id === item.id)),
        );
      // An earlier independently ordered identical item makes a subsequent named change ambiguous.
      if (!competing)
        competing = data.messages
          .slice(0, index)
          .some(
            (entry) =>
              entry.memberId === message.memberId &&
              requestClauses(entry.content).some(
                (other) =>
                  other.name &&
                  candidates(data.catalog, other.name).some((item) =>
                    items.some((value) => value.id === item.id),
                  ),
              ),
          );
      for (const entry of later) {
        if (sizeChange(entry)) continue;
        const change = compoundChange(entry);
        if (change?.kind === 'CANCEL_ALL') {
          source = entry;
          cancelled = true;
          uncertain = false;
          break;
        }
        if (change) {
          const targets = candidates(data.catalog, change.target);
          if (!targets.some((target) => items.some((item) => item.id === target.id))) {
            // Unknown targets cannot be safely attributed to an original clause.
            if (!targets.length && !cancelled) {
              source = entry;
              uncertain = true;
            }
            continue;
          }
          if (cancelled) continue; // A later independent addition is not a resurrection of this request.
          source = entry;
          if (competing || targets.length !== 1 || items.length !== 1 || uncertain) {
            if (change.kind === 'CANCEL') unresolvedCancels.add(entry.id);
            uncertain = true;
            continue;
          }
          historyMessageIds.add(entry.id);
          if (change.kind === 'CANCEL') {
            cancelled = true;
            verifiedCancels.add(entry.id);
            continue;
          }
          if (change.kind === 'QUANTITY') {
            quantity = change.quantity;
            continue;
          }
          items = candidates(data.catalog, change.replacement);
          for (const item of items) historicalIds.add(item.id);
          // Another clause or independent earlier addition of the replacement item
          // makes a subsequent cancellation non-unique.
          if (
            items.some((item) => siblingIds.has(item.id)) ||
            data.messages
              .slice(0, indexes.get(entry.id))
              .some(
                (prior) =>
                  prior.id !== message.id &&
                  prior.memberId === message.memberId &&
                  requestClauses(prior.content).some(
                    (other) =>
                      other.name &&
                      candidates(data.catalog, other.name).some((item) =>
                        items.some((value) => value.id === item.id),
                      ),
                  ),
              )
          ) {
            competing = true;
          }
          quantity = change.quantity ?? quantity;
          size = change.size;
          if (items.length !== 1) uncertain = true;
          continue;
        }
        const action = classifyAction(entry.content);
        if ((action === 'UPDATE' || action === 'REMOVE') && !sizeChange(entry) && !cancelled) {
          // Never offer ADD for an older clause if a later mutation could have superseded it.
          source = entry;
          uncertain = true;
        }
        if (
          !cancelled &&
          action === 'ADD' &&
          requestClauses(entry.content).some(
            (other) =>
              other.name &&
              candidates(data.catalog, other.name).some((item) =>
                items.some((value) => value.id === item.id),
              ),
          )
        ) {
          competing = true;
        }
      }
      const ids = items.map((item) => item.id);
      const changed = source.id !== message.id;
      const originalIds = clause.name ? candidates(data.catalog, clause.name).map((item) => item.id) : [];
      if (changed && !uncertain && originalIds.length === 1) {
        // Remove only an old choice specifically about this superseded clause. Other clauses remain.
        output.needsChoice = output.needsChoice.filter(
          (entry) =>
            entry.sourceMessageId !== message.id ||
            entry.candidateMenuItemIds.length !== 1 ||
            entry.candidateMenuItemIds[0] !== originalIds[0],
        );
      }
      if (cancelled && !uncertain) {
        // A historical item can survive in the model's final lines after A -> B -> C -> cancel C.
        // Require own source provenance from this lineage; an independent reorder of any of
        // these IDs is not stale, even when it has the same member and configuration.
        const stale = output.lines.filter(
          (line) =>
            line.memberId === message.memberId &&
            !used.has(line) &&
            (historicalIds.has(line.menuItemId) || (clause.copy && !ids.length)) &&
            ownSources(line).some((entry) => historyMessageIds.has(entry.messageId)),
        );
        const exclusivelySourced = (line: Line) =>
          !siblingIds.has(line.menuItemId) &&
          ownSources(line).every(
            (entry) =>
              historyMessageIds.has(entry.messageId) &&
              (indexes.get(entry.messageId) ?? Infinity) <= (indexes.get(source.id) ?? -1),
          );
        // Preserve the existing compound cancellation review policy; a verified replacement
        // chain can additionally remove its obsolete lines when attribution is exclusive.
        const safeToRemove = stale.filter(
          (line) => exclusivelySourced(line) && (clauses.length === 1 || historyMessageIds.size > 2),
        );
        output.lines = output.lines.filter((line) => !safeToRemove.includes(line));
        if (stale.some((line) => !safeToRemove.includes(line))) {
          unresolvedCancels.add(source.id);
          missing.push({
            clause,
            ids,
            source,
            changed: true,
            originalIds: [...historicalIds],
            historyMessageIds: [...historyMessageIds],
            cancelled: true,
          });
        }
        // Retire item-specific old choices from the verified chain, but never another
        // compound clause's choice or a later independent request.
        output.needsChoice = output.needsChoice.filter(
          (choice) =>
            choice.sourceMessageId === source.id ||
            choice.memberId !== message.memberId ||
            !historyMessageIds.has(choice.sourceMessageId) ||
            !choice.candidateMenuItemIds.length ||
            !choice.candidateMenuItemIds.every((id) => historicalIds.has(id) && !siblingIds.has(id)),
        );
        continue;
      }
      if (clause.copy && !changed) {
        const earlier = data.messages.slice(0, index).filter((entry) => entry.memberId !== message.memberId);
        const possible = originalLines.filter(
          (line) =>
            !used.has(line) &&
            earlier.some((entry) => {
              const item = data.catalog.find((value) => value.id === line.menuItemId);
              const name = item && normalizeName(item.name).replace(/ /g, '');
              return Boolean(name && normalizeName(entry.content).replace(/ /g, '').includes(name));
            }),
        );
        if (possible.length === 1) used.add(possible[0]);
        else missing.push({ clause, ids: [], source, changed });
        continue;
      }
      const matching = output.lines.filter(
        (line) =>
          line.memberId === message.memberId &&
          !used.has(line) &&
          ids.includes(line.menuItemId) &&
          line.quantity === quantity &&
          (originalLines.includes(line) ||
            (changed &&
              ownSources(line).some(
                (entry) => entry.messageId === source.id && entry.sourceType === 'CHANGE',
              ))),
      );
      const matched = matching.find((line) => {
        if (!size) return true;
        const item = items.find((entry) => entry.id === line.menuItemId);
        const requested = item && sizeIds(item, size);
        if (requested?.every((id) => line.optionIds.includes(id))) return true;
        return ownSources(line).some((entry) => {
          const at = indexes.get(entry.messageId);
          return (
            entry.sourceType === 'CHANGE' &&
            at !== undefined &&
            at > index &&
            Boolean(sizeChange(data.messages[at]))
          );
        });
      });
      if (matched && !uncertain && ids.length === 1) {
        used.add(matched);
        continue;
      }
      if (uncertain && matched && !ownSources(matched).some((entry) => entry.messageId === source.id)) {
        // If the original line still matches and the change is not attributable, keep it but
        // let the later change's review/ambiguity decide; do not recreate the original request.
        used.add(matched);
      }
      missing.push({
        clause,
        ids: uncertain ? [] : ids,
        source,
        changed,
        originalIds: [...historicalIds],
        historyMessageIds: [...historyMessageIds],
        uncertain,
      });
    }
    for (const {
      clause,
      ids,
      source,
      changed,
      originalIds = [],
      historyMessageIds = [],
      uncertain,
      cancelled,
    } of missing) {
      const relatedIds = [...new Set([...ids, ...originalIds])];
      const related = output.lines.filter(
        (line) =>
          !used.has(line) &&
          line.memberId === message.memberId &&
          (originalLines.includes(line) ||
            (changed &&
              ownSources(line).some(
                (entry) =>
                  entry.sourceType === 'CHANGE' &&
                  (entry.messageId === source.id || historyMessageIds.includes(entry.messageId)),
              )) ||
            (cancelled && ownSources(line).some((entry) => historyMessageIds.includes(entry.messageId)))) &&
          relatedIds.includes(line.menuItemId),
      );
      // A wrong item can be attributed only when exactly one unmatched named clause and
      // exactly one exclusively sourced leftover line remain.
      const leftovers = originalLines.filter((line) => !used.has(line) && output.lines.includes(line));
      const target =
        related.length === 1
          ? related[0]
          : !cancelled &&
              related.length === 0 &&
              missing.length === 1 &&
              leftovers.length === 1 &&
              ownSources(leftovers[0]).every((entry) => [message.id, source.id].includes(entry.messageId))
            ? leftovers[0]
            : undefined;
      let repair: Output['needsChoice'][number]['repair'];
      if (target) {
        used.add(target);
        const catalogItem = data.catalog.find((item) => item.id === target.menuItemId);
        const priceable =
          catalogItem &&
          (!requiresSize(catalogItem) ||
            catalogItem.options.some(
              (option) => option.optionType === 'SIZE' && target.optionIds.includes(option.id),
            ));
        const targetIds = [...new Set([...relatedIds, target.menuItemId])];
        if (
          !cancelled &&
          !uncertain &&
          ids.length > 0 &&
          (ids.length > 1 || !priceable) &&
          ownSources(target).every((entry) => [message.id, source.id].includes(entry.messageId))
        ) {
          // Unresolved duplicate merchant/size must not contribute a guessed payable line.
          output.lines = output.lines.filter((line) => line !== target);
          repair = { mode: 'RECOVER', originalMessageId: message.id, relatedMenuItemIds: targetIds };
        } else {
          repair = {
            mode: 'UPDATE',
            originalMessageId: message.id,
            targetMenuItemId: target.menuItemId,
            relatedMenuItemIds: targetIds,
          };
        }
      } else if (related.length || uncertain || cancelled || (leftovers.length && ids.length)) {
        repair = { mode: 'REVIEW', originalMessageId: message.id, relatedMenuItemIds: relatedIds };
      } else if (changed && ids.length === 1) {
        repair = { mode: 'RECOVER', originalMessageId: message.id, relatedMenuItemIds: relatedIds };
      }
      // Replace a prior AI choice for this same clause; do not leave a second independent ADD.
      const existing = output.needsChoice.find(
        (entry) =>
          entry.sourceMessageId === source.id &&
          !entry.repair &&
          ((ids.length === 0 && changed && entry.candidateMenuItemIds.length === 0) ||
            (ids.length > 0 && entry.candidateMenuItemIds.some((id) => ids.includes(id)))),
      );
      const question = (
        changed
          ? 'Vui lòng đối soát thay đổi của yêu cầu trước đó; không thêm lại món cũ: ' + clause.text
          : 'Vui lòng đối soát yêu cầu chưa được xác minh: ' + clause.text
      ).slice(0, 500);
      if (existing) {
        if (repair) {
          existing.repair = repair;
          existing.candidateMenuItemIds = ids.slice(0, 20);
        }
        continue;
      }
      const same = output.needsChoice.find(
        (entry) => entry.sourceMessageId === source.id && entry.question === question,
      );
      if (same) {
        if (repair) same.repair = repair;
        continue;
      }
      // A generic AI ambiguity on a later mutation would otherwise leave a duplicate recovery choice.
      if (changed && repair && ids.length) {
        output.needsChoice = output.needsChoice.filter(
          (entry) =>
            entry.sourceMessageId !== source.id || entry.candidateMenuItemIds.length !== 0 || entry.repair,
        );
      }
      if (output.needsChoice.length >= MAX_ORDER_AMBIGUITIES) capacityExceeded();
      output.needsChoice.push({
        memberId: message.memberId,
        sourceMessageId: source.id,
        question,
        candidateMenuItemIds: ids.slice(0, 20),
        ...(repair ? { repair } : {}),
      });
    }
  }
  for (const message of data.messages) {
    const change = compoundChange(message);
    if (change?.kind !== 'CANCEL' && change?.kind !== 'CANCEL_ALL') continue;
    if (verifiedCancels.has(message.id) && !unresolvedCancels.has(message.id)) {
      output.needsChoice = output.needsChoice.filter(
        (entry) => entry.sourceMessageId !== message.id || entry.repair,
      );
    } else if (!output.needsChoice.some((entry) => entry.sourceMessageId === message.id)) {
      if (output.needsChoice.length >= MAX_ORDER_AMBIGUITIES) capacityExceeded();
      output.needsChoice.push({
        memberId: message.memberId,
        sourceMessageId: message.id,
        question: 'Vui lòng xác nhận món cần hủy; không thêm món mới.',
        candidateMenuItemIds:
          change.kind === 'CANCEL'
            ? candidates(data.catalog, change.target)
                .map((item) => item.id)
                .slice(0, 20)
            : [],
      });
    }
  }
}

const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((value) => b.includes(value));

// "Mình giống X" where X's single earlier message is too rich for the narrow grammar (for example
// "1 mì cay bò, ít cay"). Keep the AI's copy only when it equals X's line built from exactly that
// earlier message (with the requested size, if any); otherwise the caller asks the buyer as before.
function keepVerifiedCopy(
  data: OrderInput,
  output: Output,
  message: Message,
  copy: { memberId: string; size?: Size },
  earlier: Message[],
  related: Line[],
) {
  if (earlier.length !== 1 || related.length !== 1) return false;
  const reference = earlier[0];
  const referenced = output.lines.filter(
    (line) =>
      line.memberId === copy.memberId && ownSources(line).some((source) => source.messageId === reference.id),
  );
  if (referenced.length !== 1) return false;
  const original = referenced[0];
  const own = ownSources(original);
  if (own.length !== 1 || own[0].sourceType !== 'REQUEST') return false;
  const line = related[0];
  if (line.memberId !== message.memberId || line.menuItemId !== original.menuItemId) return false;
  if (line.quantity !== original.quantity || (line.note ?? null) !== (original.note ?? null)) return false;
  const item = data.catalog.find((entry) => entry.id === original.menuItemId);
  if (!item) return false;
  const isSize = (id: string) =>
    item.options.some((option) => option.id === id && option.optionType === 'SIZE');
  const expected = copy.size
    ? [...original.optionIds.filter((id) => !isSize(id)), ...(sizeIds(item, copy.size) ?? [])]
    : original.optionIds;
  if (copy.size && sizeIds(item, copy.size) === undefined) return false;
  if (!sameIds(line.optionIds, expected)) return false;
  if (!line.sources.some((source) => source.messageId === reference.id)) {
    if (line.sources.length >= MAX_ORDER_SOURCES) return false;
    line.sources.unshift({ messageId: reference.id, sourceType: 'REFERENCE' });
  }
  output.needsChoice = output.needsChoice.filter((entry) => entry.sourceMessageId !== message.id);
  return true;
}

// Replay only explicit, independently attributable requests. Unknown turns invalidate the
// referenced member's snapshot; never use the member's final order as their historical order.
export function reconcileExplicitRequests(data: OrderInput, reviewed: Output): Output {
  const output = structuredClone(reviewed);
  const histories = new Map<string, Message[]>();
  for (const [index, message] of data.messages.entries()) {
    const direct = simpleRequest(message, data.catalog);
    const copy = copyRequest(message, data.members);
    const earlier = copy ? (histories.get(copy.memberId) ?? []).filter((entry) => !nonOrder(entry)) : [];
    const original = earlier.length === 1 ? simpleRequest(earlier[0], data.catalog) : undefined;
    const reference = copy && original?.quantity === 1 ? earlier[0] : undefined;
    const request =
      direct ??
      (copy && reference && original ? { ...original, size: copy.size ?? original.size } : undefined);
    const history = histories.get(message.memberId) ?? [];
    history.push(message);
    histories.set(message.memberId, history);
    if (!request && !copy) continue;

    // A later update, cancellation, or unclear message may change this request. Leave it to AI.
    const later = data.messages.slice(index + 1).filter((entry) => entry.memberId === message.memberId);
    if (later.some((entry) => !nonOrder(entry) && !simpleRequest(entry, data.catalog)?.addition)) continue;
    const related = output.lines.filter((line) =>
      ownSources(line).some((source) => source.messageId === message.id),
    );
    if (related.length > 1 || related.some((line) => ownSources(line).length !== 1)) continue;
    if (!request) {
      if (copy && keepVerifiedCopy(data, output, message, copy, earlier, related)) continue;
      if (output.needsChoice.some((entry) => entry.sourceMessageId === message.id)) continue;
      if (output.needsChoice.length >= MAX_ORDER_AMBIGUITIES) capacityExceeded();
      output.lines = output.lines.filter((line) => !related.includes(line));
      output.needsChoice.push({
        memberId: message.memberId,
        sourceMessageId: message.id,
        question: 'Vui lòng xác nhận món được gọi giống vì chưa xác định chắc chắn đơn tại thời điểm đó.',
        candidateMenuItemIds: [],
      });
      continue;
    }
    const options = candidates(data.catalog, request.name);
    if (!options.length) {
      // Do not silently drop a parsed explicit request when no unique line or choice exists.
      if (!related.length && !output.needsChoice.some((entry) => entry.sourceMessageId === message.id)) {
        if (output.needsChoice.length >= MAX_ORDER_AMBIGUITIES) capacityExceeded();
        output.needsChoice.push({
          memberId: message.memberId,
          sourceMessageId: message.id,
          question: 'Vui lòng xác nhận món được yêu cầu vì không tìm thấy trong menu.',
          candidateMenuItemIds: [],
        });
      }
      continue;
    }
    // A copy can only be reconstructed from a unique, earlier direct request, not from a family name.
    // Shared-name families remain ambiguous even if the request refers to another member.
    const item = options.length === 1 ? options[0] : undefined;
    const selected = item ? sizeIds(item, request.size) : undefined;
    const existingChoices = output.needsChoice.filter((entry) => entry.sourceMessageId === message.id);
    const current = related[0];
    if (item && selected !== undefined) {
      // Do not discard explicit non-size options or notes that the AI found.
      const currentItem = current && data.catalog.find((entry) => entry.id === current.menuItemId);
      if (
        current?.note ||
        current?.optionIds.some(
          (id) => !currentItem?.options.some((option) => option.id === id && option.optionType === 'SIZE'),
        )
      ) {
        continue;
      }
      const line: Line = {
        memberId: message.memberId,
        menuItemId: item.id,
        quantity: request.quantity,
        optionIds: selected,
        note: null,
        isChanged: false,
        sources: [
          ...(reference ? [{ messageId: reference.id, sourceType: 'REFERENCE' as const }] : []),
          { messageId: message.id, sourceType: 'REQUEST' },
        ],
      };
      if (current) output.lines[output.lines.indexOf(current)] = line;
      else if (output.lines.length < MAX_ORDER_LINES) output.lines.push(line);
      else capacityExceeded();
      output.needsChoice = output.needsChoice.filter((entry) => entry.sourceMessageId !== message.id);
    } else {
      const ids = options.map((entry) => entry.id).slice(0, 20);
      // Existing correct ambiguity already carries the original context; keep its wording.
      if (
        !current &&
        existingChoices.length === 1 &&
        JSON.stringify([...existingChoices[0].candidateMenuItemIds].sort()) ===
          JSON.stringify([...ids].sort())
      ) {
        continue;
      }
      if (output.needsChoice.length - existingChoices.length >= MAX_ORDER_AMBIGUITIES) capacityExceeded();
      output.lines = output.lines.filter((line) => line !== current);
      output.needsChoice = output.needsChoice.filter((entry) => entry.sourceMessageId !== message.id);
      output.needsChoice.push({
        memberId: message.memberId,
        sourceMessageId: message.id,
        question:
          'Vui lòng xác nhận ' +
          request.quantity +
          ' món và biến thể/size' +
          (request.size ? ' ' + request.size.toUpperCase() : '') +
          ' trong tin nhắn này.',
        candidateMenuItemIds: ids,
      });
    }
  }

  reconcileSizeChanges(data, output);

  // A narrowly recognized "cancel X, keep N Y unchanged" is not a CHANGE to Y.
  for (const line of output.lines) {
    const own = ownSources(line);
    if (!own.some((source) => source.sourceType === 'REQUEST')) continue;
    line.sources = line.sources.filter((source) => {
      if (source.sourceType !== 'CHANGE') return true;
      const message = data.messages.find((entry) => entry.id === source.messageId);
      if (!message || message.memberId !== line.memberId) return true;
      const match = /^(.+?) bo(?: nhe| nha)?,\s*(\d{1,3}) (.+?) giu nguyen[.!]?$/.exec(
        message.content.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd').trim(),
      );
      if (!match || Number(match[2]) !== line.quantity) return true;
      const cancelled = candidates(data.catalog, match[1]);
      const kept = candidates(data.catalog, match[3]);
      return !(
        cancelled.length === 1 &&
        kept.length === 1 &&
        cancelled[0].id !== line.menuItemId &&
        kept[0].id === line.menuItemId
      );
    });
    line.isChanged = ownSources(line).some((source) => source.sourceType === 'CHANGE');
  }
  auditCompoundRequests(data, output);
  return parseFinalOutput(output);
}

// After deterministic repair, quarantine sized items without a selected size. Keep the
// original own message and candidate so the buyer can explicitly select the option.
export function requireGeneratedSizes(data: OrderInput, reviewed: Output): Output {
  const output = structuredClone(reviewed);
  const index = new Map(data.messages.map((message, i) => [message.id, i]));
  const kept: Output['lines'] = [];
  for (const line of output.lines) {
    const item = data.catalog.find((entry) => entry.id === line.menuItemId);
    const sizes = item?.options.filter((option) => option.optionType === 'SIZE') ?? [];
    if (!item || !requiresSize(item) || sizes.some((option) => line.optionIds.includes(option.id))) {
      kept.push(line);
      continue;
    }
    const source = ownSources(line).sort(
      (a, b) => (index.get(b.messageId) ?? -1) - (index.get(a.messageId) ?? -1),
    )[0];
    if (!source || !index.has(source.messageId)) {
      throw new HttpError(422, 'invalid_ai_output', 'Missing source for sized item');
    }
    if (output.needsChoice.length >= MAX_ORDER_AMBIGUITIES) capacityExceeded();
    output.needsChoice.push({
      memberId: line.memberId,
      sourceMessageId: source.messageId,
      question:
        'Vui lòng xác nhận size của ' + item.name.slice(0, 400) + ' (số lượng ' + line.quantity + ').',
      candidateMenuItemIds: [line.menuItemId],
    });
  }
  output.lines = kept;
  return parseFinalOutput(output);
}
