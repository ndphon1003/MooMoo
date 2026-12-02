import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildOrder, fixtureChat } from './ai';
import { mockHighlands } from './highlands-fixture';
import { priceItem } from './pricing';
import { validateReview } from './review';

const { send, destroy } = vi.hoisted(() => ({ send: vi.fn(), destroy: vi.fn() }));
vi.mock('@aws-sdk/client-bedrock-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@aws-sdk/client-bedrock-runtime')>();
  return {
    ...actual,
    BedrockRuntimeClient: class {
      send = send;
      destroy = destroy;
    },
  };
});

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const members = [1, 2, 3, 4].map(id);
const drink = (n: number, name: string, prices: number[]) => ({
  id: id(n),
  name,
  basePrice: String(prices[0]),
  options: ['Nhỏ', 'Vừa', 'Lớn'].map((label, i) => ({
    id: id(n * 10 + i),
    name: label,
    optionType: 'SIZE',
    additionalPrice: String(prices[i] - prices[0]),
  })),
});
const catalog = [
  drink(10, 'Phin Sữa Đá', [29000, 39000, 45000]),
  drink(11, 'Trà Sen Vàng', [45000, 55000, 65000]),
  drink(12, 'Freeze Trà Xanh', [55000, 65000, 69000]),
  drink(13, 'Combo Hứng Khởi', [39000, 47000, 49000]),
  drink(14, 'PhinDi Hạnh Nhân', [45000, 49000, 55000]),
  drink(15, 'PhinDi Kem Sữa', [45000, 49000, 55000]),
  drink(16, 'PhinDi Choco', [45000, 49000, 55000]),
  { id: id(17), name: 'Bánh Chuối', basePrice: '29000', options: [] },
  { id: id(18), name: 'Patê', basePrice: '19000', options: [] },
];

function scenario() {
  const data = fixtureChat(catalog, members);
  const expected = mockHighlands(data);
  const coverage = data.messages.map((message) => ({
    messageId: message.id,
    disposition:
      message.id === 'highlands-1' || message.id === 'highlands-11'
        ? 'NON_ORDER'
        : message.id === 'highlands-7'
          ? 'CANCEL_OR_UPDATE'
          : 'REPRESENTED',
    relatedMessageId: message.id === 'highlands-7' ? 'highlands-4' : null,
  }));
  return { data, expected, reviewed: { ...structuredClone(expected), coverage } };
}

function invalidCoverage(output: ReturnType<typeof mockHighlands>) {
  return {
    ...output,
    coverage: [{ messageId: 'unknown', disposition: 'NON_ORDER', relatedMessageId: null }],
  };
}

function response(name: string, input: unknown) {
  return { stopReason: 'tool_use', output: { message: { content: [{ toolUse: { name, input } }] } } };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe('Bedrock order review', () => {
  it('returns the corrected second pass rather than the incomplete first draft', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    const { data, expected, reviewed } = scenario();
    const draft = structuredClone(expected);
    const copied = draft.lines.find((line) => line.memberId === members[1] && line.menuItemId === id(10))!;
    copied.menuItemId = id(11);
    copied.optionIds = [id(112)];
    copied.sources = [{ messageId: 'highlands-3', sourceType: 'REQUEST' }];
    draft.lines = draft.lines.filter((line) => line.menuItemId !== id(18));
    draft.lines.find((line) => line.menuItemId === id(13))!.optionIds = [];
    draft.lines.push({
      memberId: members[3],
      menuItemId: id(14),
      quantity: 1,
      optionIds: [id(141)],
      note: null,
      isChanged: false,
      sources: [{ messageId: 'highlands-10', sourceType: 'REQUEST' }],
    });
    draft.needsChoice = [];
    send.mockResolvedValueOnce(response('build_order', draft));
    send.mockResolvedValueOnce(response('review_order', reviewed));
    const result = await buildOrder(data);
    expect(result).toEqual({ provider: 'bedrock', output: expected });
    expect(send).toHaveBeenCalledTimes(2);
    const command = send.mock.calls[1][0];
    expect(command.input.toolConfig.toolChoice).toEqual({ tool: { name: 'review_order' } });
    expect(JSON.parse(command.input.messages[0].content[0].text)).toEqual({ ...data, proposedOrder: draft });
    const total = result.output.lines.reduce(
      (sum, line) => sum + priceItem(line, catalog, members).unitPrice * BigInt(line.quantity),
      0n,
    );
    expect(total).toBe(313000n);
    expect(destroy).toHaveBeenCalledOnce();
  });

  it('derives represented coverage without asking AI to repeat source metadata', () => {
    const { data, expected, reviewed } = scenario();
    reviewed.coverage = reviewed.coverage.filter((entry) => entry.disposition !== 'REPRESENTED');
    expect(validateReview(data, reviewed)).toEqual(expected);
  });

  it('turns an omitted addition or missing disposition into a buyer confirmation', () => {
    const { data, reviewed } = scenario();
    reviewed.coverage.pop();
    reviewed.lines = reviewed.lines.filter((line) => line.menuItemId !== id(18));
    reviewed.coverage.find((entry) => entry.messageId === 'highlands-9')!.disposition = 'NON_ORDER';
    const output = validateReview(data, reviewed);
    expect(output.lines.some((line) => line.menuItemId === id(18))).toBe(false);
    expect(output.needsChoice).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceMessageId: 'highlands-9', candidateMenuItemIds: [] }),
        expect.objectContaining({ sourceMessageId: 'highlands-11', candidateMenuItemIds: [] }),
      ]),
    );
  });

  it('rejects a ledger entry referencing an unknown message', () => {
    const { data, reviewed } = scenario();
    reviewed.coverage[0].messageId = 'not-in-chat';
    expect(() => validateReview(data, reviewed)).toThrow('inconsistent: coverage');
  });

  it('preserves valid lines and turns a missing named reference into a buyer confirmation', () => {
    const { data, reviewed } = scenario();
    reviewed.lines.find((line) => line.menuItemId === id(10))!.sources = [
      { messageId: 'highlands-3', sourceType: 'REQUEST' },
    ];
    const output = validateReview(data, reviewed);
    expect(output.lines).toHaveLength(5);
    expect(output.lines.some((line) => line.menuItemId === id(10))).toBe(false);
    expect(output.lines.some((line) => line.menuItemId === id(18))).toBe(true);
    expect(output.needsChoice).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceMessageId: 'highlands-3', candidateMenuItemIds: [] }),
      ]),
    );
  });

  it.each(['highlands-6', 'unknown'])('quarantines an invalid reference %s', (messageId) => {
    const { data, reviewed } = scenario();
    const copied = reviewed.lines.find((line) => line.menuItemId === id(10))!;
    copied.sources = [
      { messageId: 'highlands-3', sourceType: 'REQUEST' },
      { messageId, sourceType: 'REFERENCE' },
    ];
    const output = validateReview(data, reviewed);
    expect(output.lines.some((line) => line.menuItemId === id(10))).toBe(false);
    expect(output.needsChoice).toEqual(
      expect.arrayContaining([expect.objectContaining({ sourceMessageId: 'highlands-3' })]),
    );
  });

  it('fills a uniquely requested size using only the selected item catalog', () => {
    const { data, reviewed } = scenario();
    reviewed.lines.find((line) => line.menuItemId === id(13))!.optionIds = [];
    const output = validateReview(data, reviewed);
    expect(output.lines.find((line) => line.menuItemId === id(13))?.optionIds).toEqual([id(130)]);
  });

  it('moves an unavailable requested size to confirmation rather than pricing the base item', () => {
    const { data, reviewed } = scenario();
    data.catalog = data.catalog.map((item) => (item.id === id(13) ? { ...item, options: [] } : item));
    reviewed.lines.find((line) => line.menuItemId === id(13))!.optionIds = [];
    const output = validateReview(data, reviewed);
    expect(output.lines.some((line) => line.menuItemId === id(13))).toBe(false);
    expect(output.needsChoice).toEqual(
      expect.arrayContaining([expect.objectContaining({ sourceMessageId: 'highlands-8' })]),
    );
  });

  it('quarantines unknown items and foreign options and removes invalid ambiguity candidates', () => {
    const { data, reviewed } = scenario();
    reviewed.lines.find((line) => line.menuItemId === id(18))!.menuItemId = id(999);
    reviewed.lines.find((line) => line.menuItemId === id(12))!.optionIds = [id(110)];
    reviewed.needsChoice[0].candidateMenuItemIds.push(id(999), id(14));
    const output = validateReview(data, reviewed);
    expect(output.lines).toHaveLength(4);
    expect(output.needsChoice).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceMessageId: 'highlands-9' }),
        expect.objectContaining({ sourceMessageId: 'highlands-5' }),
        expect.objectContaining({
          sourceMessageId: 'highlands-10',
          candidateMenuItemIds: [id(14), id(15), id(16)],
        }),
      ]),
    );
  });

  it('deduplicates identical sources/options and quarantines overlapping duplicate lines', () => {
    const { data, reviewed } = scenario();
    const line = reviewed.lines.find((entry) => entry.menuItemId === id(12))!;
    line.sources.push({ ...line.sources[0] });
    line.optionIds.push(line.optionIds[0]);
    expect(validateReview(data, reviewed).lines.find((entry) => entry.menuItemId === id(12))).toMatchObject({
      sources: [{ messageId: 'highlands-5', sourceType: 'REQUEST' }],
      optionIds: [id(121)],
    });
    reviewed.lines.push(structuredClone(line));
    const output = validateReview(data, reviewed);
    expect(output.lines.some((entry) => entry.menuItemId === id(12))).toBe(false);
    expect(output.needsChoice).toEqual(
      expect.arrayContaining([expect.objectContaining({ sourceMessageId: 'highlands-5' })]),
    );
  });

  it('reconstructs from original input after a malformed preliminary proposal', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    const { data, expected, reviewed } = scenario();
    send.mockResolvedValueOnce(response('build_order', {}));
    send.mockResolvedValueOnce(response('review_order', reviewed));
    await expect(buildOrder(data)).resolves.toEqual({ provider: 'bedrock', output: expected });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('derives change flags from validated own sources without an extra AI call', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    const { data, expected, reviewed } = scenario();
    for (const line of reviewed.lines) line.isChanged = !line.isChanged;
    send.mockResolvedValueOnce(response('build_order', expected));
    send.mockResolvedValueOnce(response('review_order', reviewed));
    await expect(buildOrder(data)).resolves.toEqual({ provider: 'bedrock', output: expected });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('quarantines a foreign CHANGE without charging the wrong member', () => {
    const { data, reviewed } = scenario();
    const changed = reviewed.lines.find((line) => line.isChanged)!;
    changed.sources.push({ messageId: 'highlands-3', sourceType: 'CHANGE' });
    const output = validateReview(data, reviewed);
    expect(output.lines.some((line) => line.memberId === members[0])).toBe(false);
    expect(output.lines.some((line) => line.memberId === members[1] && line.menuItemId === id(10))).toBe(true);
    expect(output.needsChoice).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceMessageId: 'highlands-2', memberId: members[0] }),
        expect.objectContaining({ sourceMessageId: 'highlands-6', memberId: members[0] }),
      ]),
    );
  });

  it('derives a nonexistent member from unanimous real own sources', () => {
    const { data, expected, reviewed } = scenario();
    reviewed.lines.find((line) => line.menuItemId === id(12))!.memberId = id(999);
    expect(validateReview(data, reviewed)).toEqual(expected);
  });

  it('corrects a choice sender from the real message without retaining suspect candidates', () => {
    const { data, reviewed } = scenario();
    reviewed.needsChoice[0].memberId = members[0];
    const output = validateReview(data, reviewed);
    expect(output.needsChoice).toEqual([
      expect.objectContaining({
        memberId: members[3],
        sourceMessageId: 'highlands-10',
        candidateMenuItemIds: [],
      }),
    ]);
  });

  it('quarantines a source type conflict even if another role would be valid', () => {
    const { data, reviewed } = scenario();
    const line = reviewed.lines.find((entry) => entry.menuItemId === id(12))!;
    line.sources.push({ messageId: 'highlands-5', sourceType: 'CHANGE' });
    const output = validateReview(data, reviewed);
    expect(output.lines.some((entry) => entry.menuItemId === id(12))).toBe(false);
    expect(output.needsChoice).toEqual(
      expect.arrayContaining([expect.objectContaining({ sourceMessageId: 'highlands-5' })]),
    );
  });

  it('quarantines unknown own sources when a real own request anchors the confirmation', () => {
    const { data, reviewed } = scenario();
    const line = reviewed.lines.find((entry) => entry.menuItemId === id(12))!;
    line.sources.push({ messageId: 'unknown', sourceType: 'CHANGE' });
    const output = validateReview(data, reviewed);
    expect(output.lines.some((entry) => entry.menuItemId === id(12))).toBe(false);
    expect(output.needsChoice).toEqual(
      expect.arrayContaining([expect.objectContaining({ sourceMessageId: 'highlands-5' })]),
    );
  });

  it('rejects a line with no verifiable own anchor instead of inventing a member or purchase', () => {
    const { data, reviewed } = scenario();
    const line = reviewed.lines.find((entry) => entry.menuItemId === id(12))!;
    line.sources = [{ messageId: 'highlands-2', sourceType: 'REFERENCE' }];
    expect(() => validateReview(data, reviewed)).toThrow('inconsistent: source');
    line.sources = [{ messageId: 'unknown', sourceType: 'REQUEST' }];
    expect(() => validateReview(data, reviewed)).toThrow('inconsistent: source');
    line.sources = [{ messageId: 'highlands-2', sourceType: 'REQUEST' }];
    expect(() => validateReview(data, reviewed)).toThrow('inconsistent: source');
  });

  it('rejects an ambiguity that cannot be grounded in a real message', () => {
    const { data, reviewed } = scenario();
    reviewed.needsChoice[0].sourceMessageId = 'unknown';
    expect(() => validateReview(data, reviewed)).toThrow('inconsistent: source');
  });

  it('recovers a grounded source error through the generation pipeline without another AI call', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    const { data, expected, reviewed } = scenario();
    reviewed.lines.find((line) => line.menuItemId === id(12))!.memberId = id(999);
    send.mockResolvedValueOnce(response('build_order', expected));
    send.mockResolvedValueOnce(response('review_order', reviewed));
    await expect(buildOrder(data)).resolves.toEqual({ provider: 'bedrock', output: expected });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('repairs invalid coverage with one additional bounded review', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    const { data, expected, reviewed } = scenario();
    send.mockResolvedValueOnce(response('build_order', expected));
    send.mockResolvedValueOnce(response('review_order', invalidCoverage(expected)));
    send.mockResolvedValueOnce(response('review_order', reviewed));
    await expect(buildOrder(data)).resolves.toEqual({ provider: 'bedrock', output: expected });
    expect(send).toHaveBeenCalledTimes(3);
    expect(JSON.parse(send.mock.calls[2][0].input.messages[0].content[0].text)).toMatchObject({
      validationReason: 'coverage',
    });
  });

  it('does not fall back to an unreviewed order when repair also fails', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    const { data, expected } = scenario();
    send.mockResolvedValueOnce(response('build_order', expected));
    send.mockResolvedValueOnce(response('review_order', invalidCoverage(expected)));
    send.mockResolvedValueOnce(response('review_order', invalidCoverage(expected)));
    await expect(buildOrder(data)).rejects.toMatchObject({ code: 'invalid_ai_review', reason: 'coverage' });
    expect(send).toHaveBeenCalledTimes(3);
    expect(destroy).toHaveBeenCalledOnce();
  });

  it.each([
    'Cho mình 10 ly trà',
    'Cho mình 10 trà',
    'Cho mình 2 phần bánh',
    'Cho mình 101 ly trà',
    'Cho mình 1000 trà',
  ])('does not accept an explicit omitted request as NON_ORDER: %s', (content) => {
    const data = {
      catalog,
      members: [{ id: members[0], name: 'Buyer' }],
      messages: [{ id: 'm1', content, memberId: members[0], createdAt: new Date(0).toISOString() }],
    };
    expect(
      validateReview(data, {
        lines: [],
        needsChoice: [],
        coverage: [{ messageId: 'm1', disposition: 'NON_ORDER', relatedMessageId: null }],
      }),
    ).toMatchObject({ lines: [], needsChoice: [{ sourceMessageId: 'm1', candidateMenuItemIds: [] }] });
  });

  it.each(['Chào mọi người', '10 giờ gặp nhau nhé', 'Cho mình biết mấy giờ về', 'Cho mình hỏi quán ở đâu'])(
    'accepts ordinary non-order coverage: %s',
    (content) => {
      const data = {
        catalog,
        members: [{ id: members[0], name: 'Buyer' }],
        messages: [{ id: 'm1', content, memberId: members[0], createdAt: new Date(0).toISOString() }],
      };
      expect(
        validateReview(data, {
          lines: [],
          needsChoice: [],
          coverage: [{ messageId: 'm1', disposition: 'NON_ORDER', relatedMessageId: null }],
        }),
      ).toEqual({ lines: [], needsChoice: [] });
    },
  );
});

describe('OpenAI order review', () => {
  function openAiResponses(...calls: [string, unknown][]) {
    const fetch = vi.fn();
    for (const [name, input] of calls) {
      fetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'completed',
            output: [{ type: 'function_call', name, arguments: JSON.stringify(input) }],
          }),
        ),
      );
    }
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  afterEach(() => vi.unstubAllGlobals());

  it('runs the same draft and review passes and returns the reviewed order', async () => {
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const { data, expected, reviewed } = scenario();
    const fetch = openAiResponses(['build_order', expected], ['review_order', reviewed]);
    const beforeInference = vi.fn().mockResolvedValue(undefined);
    await expect(buildOrder(data, beforeInference)).resolves.toEqual({
      provider: 'openai',
      output: expected,
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(beforeInference).toHaveBeenCalledTimes(2);
    const [first, second] = fetch.mock.calls.map((call) => JSON.parse(call[1].body));
    expect(first.tool_choice).toEqual({ type: 'function', name: 'build_order' });
    expect(second.tool_choice).toEqual({ type: 'function', name: 'review_order' });
    expect(JSON.parse(second.input[0].content[0].text)).toHaveProperty('proposedOrder');
    expect(send).not.toHaveBeenCalled();
  });

  it('reconstructs from the input when the OpenAI draft is malformed', async () => {
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { data, expected, reviewed } = scenario();
    const fetch = openAiResponses(['wrong_tool', {}], ['review_order', reviewed]);
    await expect(buildOrder(data)).resolves.toEqual({ provider: 'openai', output: expected });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('stops before calling OpenAI when the consent check fails', async () => {
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const { HttpError } = await import('@/lib/http');
    const beforeInference = vi.fn().mockRejectedValue(new HttpError(403, 'ai_consent_required', 'denied'));
    await expect(buildOrder(scenario().data, beforeInference)).rejects.toMatchObject({
      code: 'ai_consent_required',
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports an OpenAI outage without falling back', async () => {
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('detail', { status: 500 })));
    await expect(buildOrder(scenario().data)).rejects.toMatchObject({ status: 503, code: 'ai_unavailable' });
  });
});
