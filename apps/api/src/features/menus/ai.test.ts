import { afterEach, describe, expect, it, vi } from 'vitest';
import { readMenu } from './ai';
import { menuExtractionPrompt } from './prompt';
import { aiOutputSchema } from './schema';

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
  vi.restoreAllMocks();
});

function toolResponse(input: unknown) {
  return {
    stopReason: 'tool_use',
    output: { message: { content: [{ toolUse: { name: 'read_menu', input } }] } },
  };
}

describe('menu AI adapter', () => {
  it('keeps the illustrative prompt output compatible with the strict AI schema', () => {
    const start = menuExtractionPrompt.indexOf('\n{');
    const end = menuExtractionPrompt.indexOf('\n}\n', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const example = JSON.parse(menuExtractionPrompt.slice(start + 1, end + 2));
    expect(aiOutputSchema.parse(example)).toEqual(example);
    expect(
      example.items[0].options.slice(0, 3).map((o: { additionalPrice: number }) => o.additionalPrice),
    ).toEqual([0, 10000, 16000]);
    const combo = aiOutputSchema.parse(example).items.find((item) => item.name === 'Combo Tiết kiệm');
    expect(combo?.description).toBe('Cà phê & bánh');
    expect(combo?.options.map((option) => combo.basePrice + option.additionalPrice)).toEqual([
      49000, 59000, 65000,
    ]);
  });

  it('provides deterministic mock output with size and topping', async () => {
    vi.stubEnv('AI_PROVIDER', 'mock');
    const result = await readMenu([]);
    expect(result.provider).toBe('mock');
    expect(result.items[0]).toMatchObject({
      basePrice: 35000,
      options: [
        { optionType: 'SIZE', additionalPrice: 10000 },
        { optionType: 'TOPPING', additionalPrice: 5000 },
      ],
    });
  });

  it('uses Nova 2 Lite, forced tool output and Vietnamese normalization', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    vi.stubEnv('BEDROCK_MODEL_ID', undefined);
    const bytes = Buffer.from([0xff, 0xd8, 0xff]);
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    send.mockResolvedValue(
      toolResponse({
        merchantName: '  Đất   Sài Gòn  '.normalize('NFD'),
        items: [
          {
            name: '  Cà phê   đá pha máy  '.normalize('NFD'),
            description: 'Tên gốc: Sg Café',
            basePrice: 15000,
            options: [],
          },
        ],
      }),
    );
    const result = await readMenu([{ mime: 'image/jpeg', bytes }]);
    expect(result).toMatchObject({
      provider: 'bedrock',
      merchantName: 'Đất Sài Gòn',
      items: [{ name: 'Cà phê đá pha máy', description: 'Tên gốc: Sg Café', basePrice: 15000, options: [] }],
    });
    const command = send.mock.calls[0][0];
    expect(command.input).toMatchObject({
      modelId: 'global.amazon.nova-2-lite-v1:0',
      inferenceConfig: { maxTokens: 10_000, temperature: 0.1 },
      messages: [
        {
          role: 'user',
          content: [{ image: { format: 'jpeg', source: { bytes } } }, { text: expect.any(String) }],
        },
      ],
      toolConfig: { toolChoice: { tool: { name: 'read_menu' } } },
    });
    expect(command.input.system[0].text).toBe(menuExtractionPrompt);
    expect(command.input.system[0].text).toContain('tiếng Việt');
    expect(timeout).toHaveBeenCalledWith(60_000);
    expect(destroy).toHaveBeenCalledOnce();
  });

  it('honors model override and rejects invalid or truncated extraction', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    vi.stubEnv('BEDROCK_MODEL_ID', 'custom-model');
    send.mockResolvedValueOnce(toolResponse({ merchantName: null, items: [] }));
    await expect(readMenu([])).rejects.toMatchObject({ code: 'menu_unreadable' });
    expect(send.mock.calls[0][0].input.modelId).toBe('custom-model');
    send.mockResolvedValueOnce({ ...toolResponse({}), stopReason: 'max_tokens' });
    await expect(readMenu([])).rejects.toMatchObject({ code: 'menu_unreadable' });
    send.mockResolvedValueOnce(
      toolResponse({
        merchantName: null,
        items: [{ name: 'Cà phê', description: null, basePrice: '15k', options: [] }],
      }),
    );
    await expect(readMenu([])).rejects.toMatchObject({ code: 'menu_unreadable' });
  });

  it('normalizes exact integer strings and missing nullable fields before validation', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    send.mockResolvedValueOnce(
      toolResponse({
        items: [
          {
            name: 'Phin Sữa Đá',
            basePrice: '29000',
            options: [
              { optionType: 'SIZE', name: 'Nhỏ', additionalPrice: '0' },
              { optionType: 'SIZE', name: 'Vừa', additionalPrice: '10000' },
              { optionType: 'SIZE', name: 'Lớn', additionalPrice: '16000' },
            ],
          },
        ],
      }),
    );
    expect(await readMenu([])).toMatchObject({
      merchantName: null,
      items: [
        {
          description: null,
          basePrice: 29000,
          options: [{ additionalPrice: 0 }, { additionalPrice: 10000 }, { additionalPrice: 16000 }],
        },
      ],
    });
  });

  it('repairs only certain menu output problems', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    send.mockResolvedValueOnce(
      toolResponse({
        merchantName: '   ',
        source: 'extra top-level field',
        items: [
          {
            name: 'PhinDi Hạnh Nhân',
            description: 'x'.repeat(1200),
            basePrice: '45.000đ',
            confidence: 0.9,
            options: [
              { optionType: 'size', name: 'Nhỏ', additionalPrice: '0', extra: true },
              { optionType: 'SIZE', name: 'Nhỏ', additionalPrice: 0 },
              { optionType: ' Size ', name: 'Vừa', additionalPrice: '4.000 VND' },
            ],
          },
          { name: 'Pate', description: 42, basePrice: '19,000₫' },
        ],
      }),
    );
    const menu = await readMenu([]);
    expect(menu.merchantName).toBeNull();
    expect(menu.items[0]).toMatchObject({ basePrice: 45000 });
    expect(menu.items[0].description).toHaveLength(1000);
    expect(menu.items[0].options).toEqual([
      { optionType: 'SIZE', name: 'Nhỏ', additionalPrice: 0, isAvailable: true },
      { optionType: 'SIZE', name: 'Vừa', additionalPrice: 4000, isAvailable: true },
    ]);
    expect(menu.items[1]).toMatchObject({ name: 'Pate', description: null, basePrice: 19000, options: [] });
  });

  it('still rejects a size repeated with another price and an unknown option type', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const item = (options: unknown[]) =>
      toolResponse({ items: [{ name: 'Trà', basePrice: 45000, options }] });
    send.mockResolvedValueOnce(
      item([
        { optionType: 'SIZE', name: 'Vừa', additionalPrice: 10000 },
        { optionType: 'SIZE', name: 'Vừa', additionalPrice: 12000 },
      ]),
    );
    await expect(readMenu([])).rejects.toMatchObject({ code: 'menu_unreadable' });
    send.mockResolvedValueOnce(item([{ optionType: 'KÍCH CỠ', name: 'Vừa', additionalPrice: 10000 }]));
    await expect(readMenu([])).rejects.toMatchObject({ code: 'menu_unreadable' });
  });

  it.each([null, '', '29.0', '1e4', true, -1, '1000000001'])(
    'rejects invalid or ambiguous model prices: %s',
    async (basePrice) => {
      vi.stubEnv('AI_PROVIDER', 'bedrock');
      send.mockResolvedValueOnce(toolResponse({ items: [{ name: 'Cà phê', basePrice, options: [] }] }));
      await expect(readMenu([])).rejects.toMatchObject({ code: 'menu_unreadable' });
    },
  );

  it('logs bounded diagnostics without exposing raw model output or AWS errors', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    send.mockResolvedValueOnce({
      ...toolResponse({ secret: 'sensitive-output' }),
      stopReason: 'max_tokens',
      usage: { inputTokens: 2000, outputTokens: 10_000 },
    });
    await expect(readMenu([])).rejects.toMatchObject({ code: 'menu_unreadable' });
    expect(warn).toHaveBeenCalledWith('[moomoo]', {
      event: 'menu.ai',
      reason: 'tool_output_invalid',
      stopReason: 'max_tokens',
      inputTokens: 2000,
      outputTokens: 10_000,
      toolUseCount: 1,
    });
    send.mockResolvedValueOnce(toolResponse({ merchantName: null, items: [{ name: 'sensitive-output' }] }));
    await expect(readMenu([])).rejects.toMatchObject({ code: 'menu_unreadable' });
    expect(warn).toHaveBeenCalledWith(
      '[moomoo]',
      expect.objectContaining({
        reason: 'schema_invalid',
        validationErrors: expect.arrayContaining([
          { code: 'invalid_type', path: 'items.0.basePrice', expected: 'number' },
        ]),
      }),
    );
    send.mockRejectedValueOnce(new Error('sensitive-aws-error'));
    await expect(readMenu([])).rejects.toMatchObject({ code: 'ai_unavailable' });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('sensitive-');
  });

  it('never exposes upstream AWS error details', async () => {
    vi.stubEnv('AI_PROVIDER', 'bedrock');
    send.mockRejectedValueOnce(new Error('synthetic-sensitive-aws-detail'));
    await expect(readMenu([])).rejects.toMatchObject({
      code: 'ai_unavailable',
      message: 'Menu AI is unavailable; try again or enter text',
    });
    expect(destroy).toHaveBeenCalledOnce();
  });

  it('never silently falls back to mock for an unknown provider', async () => {
    vi.stubEnv('AI_PROVIDER', 'unknown');
    await expect(readMenu([])).rejects.toMatchObject({ code: 'ai_unavailable' });
  });
});

describe('menu AI on OpenAI', () => {
  function openAi(body: unknown, status = 200) {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }
  const call = (input: unknown) => ({
    status: 'completed',
    output: [{ type: 'function_call', name: 'read_menu', arguments: JSON.stringify(input) }],
  });

  afterEach(() => vi.unstubAllGlobals());

  it('sends the menu prompt and images, then validates like Bedrock', async () => {
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const fetch = openAi(
      call({
        merchantName: null,
        items: [{ name: 'Cà phê sữa', description: null, basePrice: '29000', options: [] }],
      }),
    );
    const bytes = Buffer.from([0xff, 0xd8, 0xff]);
    const result = await readMenu([{ mime: 'image/jpeg', bytes }]);
    expect(result).toMatchObject({ provider: 'openai', items: [{ name: 'Cà phê sữa', basePrice: 29000 }] });
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.instructions).toBe(menuExtractionPrompt);
    expect(body.tool_choice).toEqual({ type: 'function', name: 'read_menu' });
    expect(body.input[0].content[0]).toEqual({
      type: 'input_image',
      image_url: 'data:image/jpeg;base64,' + bytes.toString('base64'),
      detail: 'auto',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('maps malformed output to menu_unreadable and provider errors to ai_unavailable', async () => {
    vi.stubEnv('AI_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    openAi({ status: 'completed', output: [] });
    await expect(readMenu([])).rejects.toMatchObject({ code: 'menu_unreadable' });
    openAi(call({ merchantName: null, items: [{ name: 'X', basePrice: '29k', options: [] }] }));
    await expect(readMenu([])).rejects.toMatchObject({ code: 'menu_unreadable' });
    openAi({ error: { message: 'secret detail' } }, 500);
    await expect(readMenu([])).rejects.toMatchObject({ status: 503, code: 'ai_unavailable' });
  });
});
