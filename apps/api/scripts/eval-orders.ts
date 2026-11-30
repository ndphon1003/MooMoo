/**
 * OR-02 accuracy check (#12): runs buildOrder on every chat in fixtures/ai/orders.json and scores it.
 *
 *   pnpm --filter api eval:orders               # uses AI_PROVIDER from the environment (mock by default)
 *   AI_PROVIDER=openai OPENAI_API_KEY=… pnpm --filter api eval:orders -- --out fixtures/ai/results/orders.json
 *   pnpm --filter api eval:orders -- --rescore fixtures/ai/results/orders.json   # no AI calls
 *
 * One case = one expected line (member, item, quantity, option set) or one expected "needs choice".
 * A chat is "correct without edits" when every case matches and the AI added no extra lines
 * and asked no question that was not expected.
 * Targets: ≥ 4/5 chats correct, ≥ 90% of cases matched.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildOrder, type OrderInput } from '../src/features/orders/ai';
import type { CatalogItem } from '../src/features/orders/pricing';

type Expected =
  | { member: string; item: string; quantity: number; options: string[] }
  | { member: string; needsChoice: true };
type Fixture = {
  members: Record<string, string>;
  catalogs: Record<string, { key: string; name: string; price: number; options: string[] }[]>;
  chats: { id: string; title: string; catalog: string; messages: [string, string][]; expected: Expected[] }[];
};

const root = resolve(__dirname, '..');
const fixture: Fixture = JSON.parse(readFileSync(resolve(root, 'fixtures/ai/orders.json'), 'utf8'));
const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : null;
const rescore = process.argv.includes('--rescore')
  ? JSON.parse(readFileSync(resolve(root, process.argv[process.argv.indexOf('--rescore') + 1]), 'utf8'))
  : null;
const only = process.argv.includes('--chat') ? process.argv[process.argv.indexOf('--chat') + 1] : null;

/** Stable UUIDs so reruns send the model the same input. */
function id(key: string) {
  const h = createHash('sha256')
    .update('moomoo-eval:' + key)
    .digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function catalog(name: string): CatalogItem[] {
  return fixture.catalogs[name].map((item) => ({
    id: id(name + ':' + item.key),
    merchantName: name === 'sasin' ? 'Mì cay Sasin' : 'Trà sữa nhà làm',
    name: item.name,
    basePrice: String(item.price),
    options: item.options.map((spec) => {
      const [optionType, optionName, price] = spec.split(':');
      return {
        id: id(name + ':' + item.key + ':' + optionName),
        name: optionName,
        optionType,
        additionalPrice: price ?? '0',
      };
    }),
  }));
}

async function run() {
  const provider = rescore?.summary.provider ?? process.env.AI_PROVIDER ?? 'mock';
  const model =
    rescore?.summary.model ??
    (provider === 'openai' ? (process.env.OPENAI_MODEL ?? 'gpt-4.1-mini') : provider);
  const report = [];
  let cases = 0;
  let matched = 0;
  let correctChats = 0;
  for (const chat of fixture.chats.filter((c) => !only || c.id === only)) {
    const items = catalog(chat.catalog);
    const byKey = new Map(fixture.catalogs[chat.catalog].map((item, i) => [item.key, items[i]]));
    const members = Object.entries(fixture.members).map(([key, name]) => ({ id: id('member:' + key), name }));
    const memberKey = new Map(Object.keys(fixture.members).map((key) => [id('member:' + key), key]));
    const input: OrderInput = {
      catalog: items,
      members,
      messages: chat.messages.map(([member, content], i) => ({
        id: chat.id + '-m' + (i + 1),
        memberId: id('member:' + member),
        content,
        createdAt: new Date(Date.UTC(2026, 10, 30, 5, i)).toISOString(),
      })),
    };
    const started = Date.now();
    const saved = rescore?.chats.find((c: { chat: string }) => c.chat === chat.id);
    let got: { member: string; item: string; quantity: number; options: string[]; note?: string | null }[];
    let asked: string[];
    let questions: { member: string; source: string; question: string }[] = saved?.questions ?? [];
    let error: string | null = null;
    if (saved) {
      got = saved.got;
      asked = saved.needsChoice;
      error = saved.error;
    } else {
      let output: Awaited<ReturnType<typeof buildOrder>>['output'] | null = null;
      try {
        output = (await buildOrder(input)).output;
      } catch (e) {
        error = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      }
      const optionName = (itemId: string, optionId: string) =>
        items.find((i) => i.id === itemId)?.options.find((o) => o.id === optionId)?.name ?? optionId;
      got = (output?.lines ?? []).map((line) => ({
        member: memberKey.get(line.memberId) ?? line.memberId,
        item: [...byKey].find(([, v]) => v.id === line.menuItemId)?.[0] ?? line.menuItemId,
        quantity: line.quantity,
        options: line.optionIds.map((o) => optionName(line.menuItemId, o)).sort(),
        note: line.note ?? null,
      }));
      asked = (output?.needsChoice ?? []).map((n) => memberKey.get(n.memberId) ?? n.memberId);
      questions = (output?.needsChoice ?? []).map((n) => ({
        member: memberKey.get(n.memberId) ?? n.memberId,
        source: n.sourceMessageId,
        question: n.question,
      }));
    }
    const unused = [...got];
    const results = chat.expected.map((expected) => {
      if ('needsChoice' in expected) {
        const ok = asked.includes(expected.member);
        return { expected, ok };
      }
      const want = [...expected.options].sort().join('|');
      const index = unused.findIndex(
        (line) =>
          line.member === expected.member &&
          line.item === expected.item &&
          line.quantity === expected.quantity &&
          line.options.join('|') === want,
      );
      if (index >= 0) unused.splice(index, 1);
      return { expected, ok: index >= 0 };
    });
    const ok = results.filter((r) => r.ok).length;
    const expectedQuestions = chat.expected.filter((e) => 'needsChoice' in e).map((e) => e.member);
    const extraQuestions = asked.filter((member) => !expectedQuestions.includes(member));
    const correct = !error && ok === results.length && unused.length === 0 && extraQuestions.length === 0;
    cases += results.length;
    matched += ok;
    if (correct) correctChats++;
    report.push({
      chat: chat.id,
      title: chat.title,
      correct,
      matched: ok,
      cases: results.length,
      ms: Date.now() - started,
      error,
      results,
      extraLines: unused,
      extraQuestions,
      got,
      needsChoice: asked,
      questions,
    });
    console.log(
      `${correct ? 'PASS' : 'FAIL'} ${chat.id} ${ok}/${results.length} cases${unused.length ? `, ${unused.length} extra line(s)` : ''}${error ? ` · ${error}` : ''}`,
    );
    for (const r of results.filter((r) => !r.ok)) console.log('   missed', JSON.stringify(r.expected));
    for (const line of unused) console.log('   extra ', JSON.stringify(line));
    for (const member of extraQuestions) console.log('   asked ', member, '(not expected)');
  }
  const summary = {
    task: 'OR-02',
    provider,
    model,
    ranAt: rescore?.summary.ranAt ?? new Date().toISOString(),
    chatsCorrect: `${correctChats}/${report.length}`,
    casesMatched: `${matched}/${cases}`,
    casesMatchedPercent: Math.round((matched / Math.max(cases, 1)) * 1000) / 10,
    targets: { chatsCorrect: '≥ 4/5', casesMatched: '≥ 90%' },
    pass: correctChats >= 4 && matched / Math.max(cases, 1) >= 0.9,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (out) {
    mkdirSync(dirname(resolve(root, out)), { recursive: true });
    writeFileSync(resolve(root, out), JSON.stringify({ summary, chats: report }, null, 2) + '\n');
  }
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
