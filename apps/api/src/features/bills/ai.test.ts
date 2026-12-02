import { afterEach, describe, expect, it, vi } from 'vitest';
import { readReceipt, suggestReceiptMatches } from './ai';
import { billExtractionPrompt, billReconciliationPrompt } from './prompt';
import { audit, proposeMatches } from './reconcile';
import { aiReceiptSchema, receiptSchema, suggestionsSchema } from './schema';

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

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

function toolResponse(name: string, input: unknown) {
  return {
    stopReason: 'tool_use',
    output: { message: { content: [{ toolUse: { name, input } }] } },
  };
}

function example(prompt: string) {
  const start = prompt.indexOf('\n{');
  const end = prompt.indexOf('\n}\n', start);
  return JSON.parse(prompt.slice(start + 1, end + 2));
}

const receipt = receiptSchema.parse(example(billExtractionPrompt));
const image = { mime: 'image/jpeg' as const, bytes: Buffer.from([0xff, 0xd8, 0xff]) };

describe('bill AI adapter', () => {
  it('keeps both illustrative outputs aligned with strict tool contracts', () => {
    expect(aiReceiptSchema.parse(example(billExtractionPrompt))).toEqual(receipt);
    const suggestions = example(billReconciliationPrompt);
    expect(suggestionsSchema.parse(suggestions)).toEqual(suggestions);
  });

  it('uses the extraction prompt, image and forced tool with integer amounts', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    send.mockResolvedValue(toolResponse('read_bill', receipt));
    expect(await readReceipt(image)).toEqual(receipt);
    expect(send.mock.calls[0][0].input).toMatchObject({
      system: [{ text: billExtractionPrompt }],
      messages: [
        {
          role: 'user',
          content: [
            { image: { format: 'jpeg', source: { bytes: image.bytes } } },
            { text: expect.any(String) },
          ],
        },
      ],
      toolConfig: { toolChoice: { tool: { name: 'read_bill' } } },
    });
    expect(destroy).toHaveBeenCalledOnce();
  });

  it.each([
    { ...receipt, totalDiscount: null, totalFee: null },
    { ...receipt, items: [] },
    { ...receipt, items: [{ ...receipt.items[0], quantity: null, unitPrice: null }] },
  ])('rejects unreadable essential fields rather than guessing', async (value) => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    send.mockResolvedValue(toolResponse('read_bill', value));
    await expect(readReceipt(image)).rejects.toMatchObject({ code: 'bill_unreadable' });
  });

  it.each([
    { ...receipt, totalDiscount: null },
    { ...receipt, totalFee: null },
    { ...receipt, totalAmount: null },
    { ...receipt, subtotal: null },
    { ...receipt, items: [{ ...receipt.items[0], quantity: null }, receipt.items[1]] },
    { ...receipt, items: [{ ...receipt.items[0], unitPrice: null }, receipt.items[1]] },
    { ...receipt, items: [{ ...receipt.items[0], totalAmount: null }, receipt.items[1]] },
  ])('recovers a uniquely determined field', async (value) => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    send.mockResolvedValue(toolResponse('read_bill', value));
    expect(await readReceipt(image)).toEqual(receipt);
  });

  it('recovers absent fee for the Highlands voucher receipt without guessing a fee', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    const highlands = {
      merchantName: 'HIGHLANDS COFFEE',
      billNumber: '001',
      subtotal: 178000,
      totalDiscount: 20000,
      totalFee: null,
      totalAmount: 158000,
      items: [
        { itemName: 'Phin Di Hạnh Nhân - Nhỏ', quantity: 1, unitPrice: 45000, totalAmount: 45000 },
        { itemName: 'Phin Di Hạnh Nhân - Vừa', quantity: 1, unitPrice: 49000, totalAmount: 49000 },
        { itemName: 'Pate', quantity: 1, unitPrice: 19000, totalAmount: 19000 },
        { itemName: 'Freeze Trà Xanh - Vừa', quantity: 1, unitPrice: 65000, totalAmount: 65000 },
      ],
    };
    send.mockResolvedValue(toolResponse('read_bill', highlands));
    expect(await readReceipt(image)).toEqual({ ...highlands, totalFee: 0 });
  });

  it('reports field paths, not raw OCR values, for unresolved fields', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    send.mockResolvedValue(toolResponse('read_bill', { ...receipt, totalDiscount: null, totalFee: null }));
    await expect(readReceipt(image)).rejects.toMatchObject({
      code: 'bill_unreadable',
      message: expect.stringContaining('totalDiscount, totalFee'),
    });
  });

  it('rejects an inferred negative adjustment instead of forcing zero', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    send.mockResolvedValue(toolResponse('read_bill', { ...receipt, totalFee: null, totalAmount: 79000 }));
    await expect(readReceipt(image)).rejects.toMatchObject({ code: 'bill_unreadable' });
  });

  it('keeps visible arithmetic mismatches for backend review', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    const changed = { ...receipt, totalAmount: 82001 };
    send.mockResolvedValue(toolResponse('read_bill', changed));
    expect(await readReceipt(image)).toEqual(changed);
  });

  it('rejects malformed, unexpected and truncated tool responses', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    send.mockResolvedValueOnce(toolResponse('read_bill', { ...receipt, subtotal: '90k' }));
    await expect(readReceipt(image)).rejects.toMatchObject({ code: 'bill_ai_invalid' });
    send.mockResolvedValueOnce(toolResponse('wrong_tool', receipt));
    await expect(readReceipt(image)).rejects.toMatchObject({ code: 'bill_ai_invalid' });
    send.mockResolvedValueOnce({ ...toolResponse('read_bill', receipt), stopReason: 'max_tokens' });
    await expect(readReceipt(image)).rejects.toMatchObject({ code: 'bill_ai_invalid' });
  });

  it('ignores oversized optional purchase time without rejecting valid amounts', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    send.mockResolvedValue(
      toolResponse('read_bill', { ...receipt, purchasedAt: '2025-01-24T14:37' + 'x'.repeat(80) }),
    );
    expect(await readReceipt(image)).toEqual({ ...receipt, purchasedAt: null });
  });

  it('deduplicates grounded hints and quarantines unknown or conflicting bill references', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    const first = '00000000-0000-4000-8000-000000000001';
    const second = '00000000-0000-4000-8000-000000000002';
    const unknown = '00000000-0000-4000-8000-000000000003';
    const order = [first, second].map((id) => ({
      id,
      memberId: id,
      itemName: 'Cà phê mẫu',
      quantity: 1,
      remaining: 1,
      unitPrice: 40000n,
    }));
    const threeLines = { ...receipt, items: [receipt.items[0], receipt.items[0], receipt.items[0]] };
    send.mockResolvedValue(
      toolResponse('match_bill', {
        suggestions: [
          { billIndex: '0', orderItemIds: [first, first] },
          { billIndex: 0, orderItemIds: [first] },
          { billIndex: 1, orderItemIds: [first, unknown] },
          { billIndex: 1, orderItemIds: [first] },
          { billIndex: 2, orderItemIds: [first] },
          { billIndex: 2, orderItemIds: [second] },
          { billIndex: 99, orderItemIds: [second] },
        ],
      }),
    );
    expect(await suggestReceiptMatches(threeLines, order)).toEqual([{ billIndex: 0, orderItemIds: [first] }]);
  });

  it('keeps invalid AI assignments blocking through the reconciliation audit', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    const id = '00000000-0000-4000-8000-000000000001';
    const order = [
      {
        id,
        memberId: id,
        itemName: receipt.items[0].itemName,
        quantity: receipt.items[0].quantity,
        remaining: receipt.items[0].quantity,
        unitPrice: BigInt(receipt.items[0].unitPrice),
      },
    ];
    send.mockResolvedValue(
      toolResponse('match_bill', {
        suggestions: [
          { billIndex: 0, orderItemIds: [id] },
          { billIndex: 1, orderItemIds: ['invalid-id'] },
        ],
      }),
    );
    const members = new Set([id]);
    const hints = await suggestReceiptMatches(receipt, order);
    const matches = proposeMatches(receipt, order, members, hints);
    expect(matches).toEqual([
      { billIndex: 0, orderItemId: id, memberId: id, quantity: receipt.items[0].quantity },
    ]);
    expect(audit(receipt, order, members, matches)).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'MEMBER', billIndex: 1 })]),
    );
  });

  it('passes selected variants and remaining quantities, not member identities, to matching', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    const id = '00000000-0000-4000-8000-000000000001';
    const suggestions = { suggestions: [{ billIndex: 0, orderItemIds: [id] }] };
    send.mockResolvedValue(toolResponse('match_bill', suggestions));
    const result = await suggestReceiptMatches(receipt, [
      {
        id,
        memberId: 'private-member',
        itemName: 'Cà phê mẫu',
        selectedOptions: [{ optionType: 'SIZE', name: 'Nhỏ' }],
        quantity: 2,
        remaining: 1,
        unitPrice: 40000n,
      },
    ]);
    expect(result).toEqual(suggestions.suggestions);
    const command = send.mock.calls[0][0].input;
    expect(command.system).toEqual([{ text: billReconciliationPrompt }]);
    expect(command.toolConfig.toolChoice).toEqual({ tool: { name: 'match_bill' } });
    const data = JSON.parse(command.messages[0].content[0].text);
    expect(data.order).toEqual([
      {
        id,
        itemName: 'Cà phê mẫu',
        menuItemId: null,
        selectedOptions: [{ optionType: 'SIZE', name: 'Nhỏ' }],
        quantity: 1,
        unitPrice: '40000',
      },
    ]);
    expect(command.messages[0].content[0].text).not.toContain('private-member');
  });
});

describe('bill AI on OpenAI', () => {
  function openAi(name: string, input: unknown) {
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: 'completed',
          output: [{ type: 'function_call', name, arguments: JSON.stringify(input) }],
        }),
      ),
    );
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  afterEach(() => vi.unstubAllGlobals());

  it('reads a receipt image with the extraction prompt and completes it', async () => {
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const fetch = openAi('read_bill', { ...receipt, totalFee: null });
    expect(await readReceipt(image)).toEqual(receipt);
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.instructions).toBe(billExtractionPrompt);
    expect(body.tool_choice).toEqual({ type: 'function', name: 'read_bill' });
    expect(body.input[0].content[0].image_url).toBe(
      'data:image/jpeg;base64,' + image.bytes.toString('base64'),
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects schema-invalid output and hides provider failures', async () => {
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    openAi('read_bill', { ...receipt, subtotal: '90k' });
    await expect(readReceipt(image)).rejects.toMatchObject({ code: 'bill_ai_invalid' });
    openAi('wrong_tool', receipt);
    await expect(readReceipt(image)).rejects.toMatchObject({ code: 'bill_ai_invalid' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('detail', { status: 429 })));
    await expect(readReceipt(image)).rejects.toMatchObject({ status: 503, code: 'ai_unavailable' });
  });

  it('leaves a malformed or stale hint unmatched instead of failing the entire review', async () => {
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const id = '00000000-0000-4000-8000-000000000001';
    openAi('match_bill', {
      suggestions: [
        { billIndex: 0, orderItemIds: ['invalid-id'] },
        { billIndex: 1, orderItemIds: [id] },
      ],
    });
    const result = await suggestReceiptMatches(receipt, [
      { id, memberId: id, itemName: 'Cà phê mẫu', quantity: 1, remaining: 1, unitPrice: 40000n },
    ]);
    expect(result).toEqual([{ billIndex: 1, orderItemIds: [id] }]);
  });

  it('matches with text only and without member identities', async () => {
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const id = '00000000-0000-4000-8000-000000000001';
    const suggestions = { suggestions: [{ billIndex: 0, orderItemIds: [id] }] };
    const fetch = openAi('match_bill', suggestions);
    const result = await suggestReceiptMatches(receipt, [
      {
        id,
        memberId: 'private-member',
        itemName: 'Cà phê mẫu',
        quantity: 1,
        remaining: 1,
        unitPrice: 40000n,
      },
    ]);
    expect(result).toEqual(suggestions.suggestions);
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.instructions).toBe(billReconciliationPrompt);
    expect(body.input[0].content).toHaveLength(1);
    expect(body.input[0].content[0].type).toBe('input_text');
    expect(body.input[0].content[0].text).not.toContain('private-member');
  });
});
