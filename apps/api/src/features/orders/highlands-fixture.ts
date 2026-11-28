import type { OrderInput } from './ai';
import type { CatalogItem } from './pricing';
import type { Output } from './schema';

function normalize(value: string) {
  return value.normalize('NFC').toLocaleLowerCase('vi').replace(/\s+/g, ' ').trim();
}

const names = {
  coffee: 'Phin Sữa Đá',
  tea: 'Trà Sen Vàng',
  freeze: 'Freeze Trà Xanh',
  bread: 'Bánh mì que Patê',
  combo: 'Combo Hứng Khởi',
  ambiguous: 'PhinDi',
};

function match(catalog: CatalogItem[], name: string) {
  const target = normalize(name);
  return catalog.filter((item) => {
    const actual = normalize(item.name);
    if (target === normalize(names.bread)) return /^(bánh mì que )?patê$/.test(actual);
    if (target === normalize(names.combo)) return /^(combo )?hứng khởi$/.test(actual);
    return actual === target;
  });
}

export function isHighlandsCatalog(catalog: CatalogItem[]) {
  const signatures = [names.coffee, names.tea, names.freeze];
  return signatures.filter((name) => match(catalog, name).length > 0).length >= 2;
}

// Fixed natural chat independent of database prices, UUIDs and item order.
export function highlandsMessages(data: OrderInput) {
  const add = (member: number, content: string) => {
    if (!data.members[member]) return;
    data.messages.push({
      id: 'highlands-' + (data.messages.length + 1),
      memberId: data.members[member].id,
      content,
      createdAt: new Date(Date.UTC(2026, 0, 1, 12, data.messages.length)).toISOString(),
    });
  };
  add(0, 'Mọi người uống gì, mình đang ở quán nè.');
  add(0, 'Cho mình 1 phin sữa M nha.');
  add(1, 'Mình giống Thành viên 1 nhưng size L nhé.');
  add(2, 'Cho mình 2 trà sen size S và 1 bánh chuối.');
  add(3, 'Mình lấy 1 freeze trà xanh size M.');
  add(0, 'À đổi phin sữa sang trà sen size M nha, ít đá.');
  add(2, 'Bánh chuối bỏ nhé, 2 trà sen giữ nguyên.');
  add(3, 'Thêm 1 combo Hứng Khởi size S cho mình.');
  add(1, 'Cho mình thêm 1 bánh mì que patê nữa.');
  add(3, 'Thêm cho mình 1 PhinDi size M nữa nha.');
  add(1, 'Tầm mấy giờ mọi người về?');
  return data;
}

// A deterministic fixture oracle, not an NLP engine. Missing/duplicate items or size options
// are surfaced as ambiguities rather than guessed. Real Bedrock sees only the chat and catalog.
export function mockHighlands(data: OrderInput): Output {
  const lines: Output['lines'] = [];
  const needsChoice: Output['needsChoice'] = [];
  const findMessage = (prefix: string) => data.messages.find((message) => message.content.startsWith(prefix));
  function add(
    prefix: string,
    name: string,
    quantity: number,
    size?: 'S' | 'M' | 'L',
    previousPrefix?: string,
    referencePrefix?: string,
    note?: string,
  ) {
    const message = findMessage(prefix);
    if (!message) return;
    const candidates = match(data.catalog, name);
    const item = candidates.length === 1 ? candidates[0] : undefined;
    const sizeNames = { S: /^(s|nhỏ)(\s|\(|$)/i, M: /^(m|vừa)(\s|\(|$)/i, L: /^(l|lớn)(\s|\(|$)/i };
    const options = item?.options.filter(
      (option) => option.optionType === 'SIZE' && size && sizeNames[size].test(normalize(option.name)),
    );
    if (!item || (size && options?.length !== 1)) {
      needsChoice.push({
        memberId: message.memberId,
        sourceMessageId: message.id,
        question: 'Cần xác nhận món hoặc size',
        candidateMenuItemIds: candidates.map((entry) => entry.id).slice(0, 20),
      });
      return;
    }
    const previous = previousPrefix ? findMessage(previousPrefix) : undefined;
    const reference = referencePrefix ? findMessage(referencePrefix) : undefined;
    lines.push({
      memberId: message.memberId,
      menuItemId: item.id,
      quantity,
      optionIds: size && options ? [options[0].id] : [],
      note: note ?? null,
      isChanged: Boolean(previous),
      sources: [
        ...(previous ? [{ messageId: previous.id, sourceType: 'REQUEST' as const }] : []),
        ...(reference ? [{ messageId: reference.id, sourceType: 'REFERENCE' as const }] : []),
        { messageId: message.id, sourceType: previous ? 'CHANGE' : 'REQUEST' },
      ],
    });
  }
  add('À đổi', names.tea, 1, 'M', 'Cho mình 1 phin', undefined, 'ít đá');
  add('Mình giống', names.coffee, 1, 'L', undefined, 'Cho mình 1 phin');
  add('Cho mình 2 trà', names.tea, 2, 'S');
  add('Mình lấy', names.freeze, 1, 'M');
  add('Thêm 1 combo', names.combo, 1, 'S');
  add('Cho mình thêm 1 bánh mì', names.bread, 1);
  const ambiguous = findMessage('Thêm cho mình 1 PhinDi');
  if (ambiguous) {
    needsChoice.push({
      memberId: ambiguous.memberId,
      sourceMessageId: ambiguous.id,
      question: 'Bạn muốn PhinDi Hạnh Nhân, Kem Sữa hay Choco (size M)?',
      candidateMenuItemIds: data.catalog
        .filter((item) => normalize(item.name).startsWith(normalize(names.ambiguous)))
        .map((item) => item.id)
        .slice(0, 20),
    });
  }
  return { lines, needsChoice };
}
