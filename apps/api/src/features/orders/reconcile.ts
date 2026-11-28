import { HttpError } from '@/lib/http';
import type { OrderInput, Message } from './ai';
import { requiresSize, type CatalogItem } from './pricing';
import {
  capacityExceeded,
  MAX_ORDER_AMBIGUITIES,
  MAX_ORDER_LINES,
  MAX_ORDER_SOURCES,
  parseOutput,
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

function simpleRequest(message: Message): Request | undefined {
  const text = normalizeName(message.content);
  const match =
    /^(cho (?:minh|toi|to|em)(?: them)?|them(?: cho (?:minh|toi|to|em))?|(?:minh|toi|to|em) (?:lay|goi|dat|them)) (\d{1,3}) (.+)$/.exec(
      text,
    );
  if (!match) return;
  const quantity = Number(match[2]);
  if (quantity < 1 || quantity > 100) return;
  const body = match[3].replace(/(?: (?:nua|nha|nhe|cho minh|cho toi))+$/g, '');
  if (/\b(?:va|hoac|doi|bo|huy|khong|it|nhieu|them|bot)\b/.test(body)) return;
  const size = /(?: size)? ([sml])$/.exec(body);
  const name = size ? body.slice(0, size.index) : body;
  if (!name) return;
  return { name, quantity, size: size?.[1] as Size | undefined, addition: match[1].includes('them') };
}

function candidates(catalog: CatalogItem[], raw: string) {
  // Category-qualified labels such as "bánh mì que patê" may appear as just "Patê" in the menu.
  const name = normalizeName(raw);
  const compact = (s: string) => normalizeName(s).replace(/ /g, '');
  const exact = catalog.filter((item) => compact(item.name) === compact(name));
  if (exact.length) return exact;
  const short = name.replace(/^banh mi que /, '');
  if (short !== name) {
    const matches = catalog.filter((item) => normalizeName(item.name) === short);
    if (matches.length) return matches;
  }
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
  const numbers: Record<string, number> = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6 };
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
    const match = /^(\d{1,3}|mot|hai|ba|bon|nam|sau) (?:ly |coc |phan |cai )?(.+)$/.exec(body);
    if (!match) continue;
    const quantity = numbers[match[1]] ?? Number(match[1]);
    if (quantity < 1 || quantity > 100) continue;
    const sizeMatch = /(?: size)? (s|m|l|nho|vua|lon)$/.exec(match[2]);
    const label = sizeMatch?.[1];
    const size =
      label === 's' || label === 'nho'
        ? 's'
        : label === 'm' || label === 'vua'
          ? 'm'
          : label
            ? 'l'
            : undefined;
    const name = sizeMatch ? match[2].slice(0, sizeMatch.index) : match[2];
    if (name) clauses.push({ text, quantity, name, size });
  }
  return clauses;
}

export function classifyAction(content: string): 'ADD' | 'UPDATE' | 'REMOVE' | 'UNKNOWN' {
  const text = normalizeName(content);
  if (/\b(?:va|roi) (?:them|goi|lay|doi|bo|huy)\b/.test(text)) return 'UNKNOWN';
  if (/^(?:a )?(?:thoi )?(?:doi|sua|chuyen|thay)\b/.test(text)) return 'UPDATE';
  if (
    /^(?:a )?(?:thoi )?(?:bo|huy|khong lay|khong goi)\b/.test(text) ||
    /\b(?:bo|huy)(?: nhe| nha| di)?$/.test(text)
  )
    return 'REMOVE';
  if (simpleRequest({ id: '', memberId: '', content, createdAt: '' }) || requestClauses(content).length)
    return 'ADD';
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

function auditCompoundRequests(data: OrderInput, output: Output) {
  const indexes = new Map(data.messages.map((message, i) => [message.id, i]));
  for (const [index, message] of data.messages.entries()) {
    const clauses = requestClauses(message.content);
    if (clauses.length < 2 || classifyAction(message.content) === 'REMOVE') continue;
    const lines = output.lines.filter(
      (line) =>
        line.memberId === message.memberId &&
        ownSources(line).some((source) => source.messageId === message.id),
    );
    const used = new Set<Line>();
    const missing: { clause: Clause; ids: string[] }[] = [];
    // Check named clauses first, then copy clauses against remaining lines.
    for (const clause of [...clauses].sort((a, b) => Number(Boolean(a.copy)) - Number(Boolean(b.copy)))) {
      const items = clause.name ? candidates(data.catalog, clause.name) : [];
      const ids = items.map((item) => item.id);
      if (clause.copy) {
        const earlier = data.messages.slice(0, index).filter((entry) => entry.memberId !== message.memberId);
        const possible = lines.filter(
          (line) =>
            !used.has(line) &&
            earlier.some((entry) =>
              (() => {
                const item = data.catalog.find((value) => value.id === line.menuItemId);
                const name = item && normalizeName(item.name).replace(/ /g, '');
                return Boolean(name && normalizeName(entry.content).replace(/ /g, '').includes(name));
              })(),
            ),
        );
        if (possible.length === 1) used.add(possible[0]);
        else missing.push({ clause, ids: [] });
        continue;
      }
      const matching = lines.filter(
        (line) => !used.has(line) && ids.includes(line.menuItemId) && line.quantity === clause.quantity,
      );
      const matched = matching.find((line) => {
        if (!clause.size) return true;
        const item = items.find((entry) => entry.id === line.menuItemId);
        const requested = item && sizeIds(item, clause.size);
        if (requested?.every((id) => line.optionIds.includes(id))) return true;
        // A later explicit size change is allowed to supersede the original size.
        return ownSources(line).some((source) => {
          const at = indexes.get(source.messageId);
          return (
            source.sourceType === 'CHANGE' &&
            at !== undefined &&
            at > index &&
            Boolean(sizeChange(data.messages[at]))
          );
        });
      });
      if (matched) {
        used.add(matched);
        continue;
      }
      // A uniquely named, explicitly cancelled item is not an omitted request.
      const cancelled =
        ids.length === 1 &&
        data.messages.slice(index + 1).some((later) => {
          if (later.memberId !== message.memberId) return false;
          const text = normalizeName(later.content);
          const match =
            /^(?:thoi )?(?:bo|huy) (.+?)(?: nhe| nha| di)?$/.exec(text) ??
            /^(.+?) (?:bo|huy)(?: nhe| nha| di)?(?: \d+ .+ giu nguyen)?$/.exec(text);
          if (!match) return false;
          const cancelItems = candidates(data.catalog, match[1]);
          return cancelItems.length === 1 && cancelItems[0].id === ids[0];
        });
      if (!cancelled) missing.push({ clause, ids });
    }
    for (const { clause, ids } of missing) {
      const existing = output.needsChoice.some(
        (entry) =>
          entry.sourceMessageId === message.id &&
          ids.length > 0 &&
          entry.candidateMenuItemIds.some((id) => ids.includes(id)),
      );
      if (existing) continue;
      const question = ('Vui lòng đối soát yêu cầu chưa được xác minh: ' + clause.text).slice(0, 500);
      if (
        output.needsChoice.some(
          (entry) => entry.sourceMessageId === message.id && entry.question === question,
        )
      )
        continue;
      if (output.needsChoice.length >= MAX_ORDER_AMBIGUITIES) capacityExceeded();
      output.needsChoice.push({
        memberId: message.memberId,
        sourceMessageId: message.id,
        question,
        candidateMenuItemIds: ids.slice(0, 20),
      });
    }
  }
}

// Replay only explicit, independently attributable requests. Unknown turns invalidate the
// referenced member's snapshot; never use the member's final order as their historical order.
export function reconcileExplicitRequests(data: OrderInput, reviewed: Output): Output {
  const output = structuredClone(reviewed);
  const histories = new Map<string, Message[]>();
  for (const [index, message] of data.messages.entries()) {
    const direct = simpleRequest(message);
    const copy = copyRequest(message, data.members);
    const earlier = copy ? (histories.get(copy.memberId) ?? []).filter((entry) => !nonOrder(entry)) : [];
    const original = earlier.length === 1 ? simpleRequest(earlier[0]) : undefined;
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
    if (later.some((entry) => !nonOrder(entry) && !simpleRequest(entry)?.addition)) continue;
    const related = output.lines.filter((line) =>
      ownSources(line).some((source) => source.messageId === message.id),
    );
    if (related.length > 1 || related.some((line) => ownSources(line).length !== 1)) continue;
    if (!request) {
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
    if (!options.length) continue;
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
  return parseOutput(output);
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
  return parseOutput(output);
}
