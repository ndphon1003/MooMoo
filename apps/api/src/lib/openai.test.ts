import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { strictJsonSchema, openAiImage, openAiToolCall } from './openai';
import { outputSchema } from '@/features/orders/schema';
import { reviewSchema } from '@/features/orders/review';
import { aiOutputSchema } from '@/features/menus/schema';
import { aiReceiptSchema, suggestionsSchema } from '@/features/bills/schema';

const args = () => ({
  name: 'read_menu',
  description: 'Extract the menu',
  instructions: 'Extract the menu',
  schema: z.object({ count: z.number() }),
  content: [{ type: 'input_text' as const, text: 'Synthetic menu' }],
  signal: new AbortController().signal,
});

function completed(output: unknown[]) {
  return new Response(JSON.stringify({ status: 'completed', output }));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('OpenAI adapter', () => {
  it('forces one function call, disables storage and returns its arguments', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.stubEnv('OPENAI_MODEL', undefined);
    const fetch = vi
      .fn()
      .mockResolvedValue(completed([{ type: 'function_call', name: 'read_menu', arguments: '{"count":2}' }]));
    vi.stubGlobal('fetch', fetch);
    expect(await openAiToolCall(args())).toEqual({ count: 2 });
    const [url, request] = fetch.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/responses');
    expect(request.redirect).toBe('error');
    expect(request.headers.Authorization).toBe('Bearer test-key');
    const body = JSON.parse(request.body);
    expect(body).toMatchObject({
      model: 'gpt-4.1-mini',
      instructions: 'Extract the menu',
      store: false,
      temperature: 0.1,
      parallel_tool_calls: false,
      tool_choice: { type: 'function', name: 'read_menu' },
      tools: [
        {
          type: 'function',
          name: 'read_menu',
          strict: true,
          parameters: { type: 'object', required: ['count'], additionalProperties: false },
        },
      ],
      input: [{ role: 'user', content: [{ type: 'input_text', text: 'Synthetic menu' }] }],
    });
    expect(body.tools[0].parameters.$schema).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('test-key');
  });

  it('honours OPENAI_MODEL and omits temperature for non GPT-4 models', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.stubEnv('OPENAI_MODEL', 'o4-mini');
    const fetch = vi
      .fn()
      .mockResolvedValue(completed([{ type: 'function_call', name: 'read_menu', arguments: '{"count":1}' }]));
    vi.stubGlobal('fetch', fetch);
    await openAiToolCall(args());
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.model).toBe('o4-mini');
    expect(body).not.toHaveProperty('temperature');
  });

  it('refuses to call without a key', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(openAiToolCall(args())).rejects.toMatchObject({ status: 503, code: 'ai_unavailable' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    { status: 'incomplete', output: [] },
    { status: 'completed', output: [] },
    { status: 'completed', output: [{ type: 'function_call', name: 'wrong', arguments: '{}' }] },
    { status: 'completed', output: [{ type: 'function_call', name: 'read_menu', arguments: '{' }] },
    {
      status: 'completed',
      output: [
        { type: 'function_call', name: 'read_menu', arguments: '{}' },
        { type: 'function_call', name: 'read_menu', arguments: '{}' },
      ],
    },
  ])('rejects incomplete or malformed provider results', async (body) => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body))));
    await expect(openAiToolCall(args())).rejects.toMatchObject({ status: 422, code: 'invalid_ai_output' });
  });

  it('does not expose provider errors or credentials in errors or logs', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('invalid key test-key sk-secret', { status: 401 })),
    );
    const error = await openAiToolCall(args()).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 503, code: 'ai_unavailable' });
    expect(String((error as Error).message)).not.toContain('test-key');
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/test-key|sk-secret/);
    expect(warn).toHaveBeenCalledWith('[moomoo]', {
      event: 'openai',
      tool: 'read_menu',
      reason: 'http_status',
      status: 401,
    });
  });

  it('reports a timeout when the caller aborts', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const controller = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => {
        controller.abort();
        return Promise.reject(new DOMException('aborted', 'AbortError'));
      }),
    );
    await expect(openAiToolCall({ ...args(), signal: controller.signal })).rejects.toMatchObject({
      status: 504,
      code: 'ai_timeout',
    });
  });

  it.each(Object.entries({ outputSchema, reviewSchema, aiOutputSchema, aiReceiptSchema, suggestionsSchema }))(
    'converts the %s tool contract for strict function calling',
    (_, schema) => {
      const strict = JSON.stringify(strictJsonSchema(z.toJSONSchema(schema)));
      expect(strict).not.toMatch(/"(\$schema|minLength|maxLength)"/);
      const walk = (node: unknown): void => {
        if (Array.isArray(node)) return node.forEach(walk);
        if (!node || typeof node !== 'object') return;
        const record = node as Record<string, unknown>;
        if (record.type === 'object') {
          expect(record.additionalProperties).toBe(false);
          expect(record.required).toEqual(Object.keys(record.properties as object));
        }
        if (record.format) expect(record).not.toHaveProperty('pattern');
        Object.values(record).forEach(walk);
      };
      walk(JSON.parse(strict));
    },
  );

  it('requires optional properties to accept null under strict mode', () => {
    const optional = z.object({ a: z.string(), b: z.string().nullable().optional() }).strict();
    expect(strictJsonSchema(z.toJSONSchema(optional))).toMatchObject({ required: ['a', 'b'] });
    const unsafe = z.object({ a: z.string().optional() }).strict();
    expect(() => strictJsonSchema(z.toJSONSchema(unsafe))).toThrow('must be nullable');
  });

  it('encodes stored images as data URLs', () => {
    expect(openAiImage({ mime: 'image/png', bytes: Buffer.from([1, 2, 3]) })).toEqual({
      type: 'input_image',
      image_url: 'data:image/png;base64,AQID',
      detail: 'auto',
    });
  });
});
