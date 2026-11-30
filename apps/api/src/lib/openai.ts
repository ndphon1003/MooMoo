import { z } from 'zod';
import { HttpError } from './http';
import type { StoredImage } from './storage';

export const defaultOpenAiModel = 'gpt-4.1-mini';

export type OpenAiContent =
  { type: 'input_text'; text: string } | { type: 'input_image'; image_url: string; detail: 'auto' };

type Reason = 'not_configured' | 'request_failed' | 'timeout' | 'http_status' | 'invalid_output';

// Log only controlled metadata: never the key, request data, response body or provider error text.
function logFailure(name: string, reason: Reason, status?: number) {
  console.warn('[moomoo]', { event: 'openai', tool: name, reason, ...(status ? { status } : {}) });
}

type JsonSchema = { [key: string]: unknown };

// Keywords strict mode does not accept. Zod still enforces them when the caller validates the result.
const unsupported = new Set(['$schema', 'minLength', 'maxLength']);

function isNullable(schema: JsonSchema) {
  return (
    schema.type === 'null' ||
    (Array.isArray(schema.type) && schema.type.includes('null')) ||
    (Array.isArray(schema.anyOf) && schema.anyOf.some((entry) => (entry as JsonSchema).type === 'null'))
  );
}

/**
 * Converts a Zod JSON schema for OpenAI strict function calling, so decoding is constrained to the
 * schema (for example, IDs must be well-formed UUIDs). Strict mode requires every property, so an
 * optional property must already accept null; otherwise the schema cannot be used strictly.
 */
export function strictJsonSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strictJsonSchema);
  if (!node || typeof node !== 'object') return node;
  const schema = node as JsonSchema;
  const result: JsonSchema = {};
  for (const [key, value] of Object.entries(schema)) {
    if (unsupported.has(key)) continue;
    // A uuid/date-time format is enforced natively; the long Zod regex adds nothing.
    if (key === 'pattern' && typeof schema.format === 'string') continue;
    if (key === 'properties') {
      result.properties = Object.fromEntries(
        Object.entries(value as JsonSchema).map(([name, child]) => [name, strictJsonSchema(child)]),
      );
    } else {
      result[key] = strictJsonSchema(value);
    }
  }
  if (result.type === 'object' && result.properties) {
    const properties = result.properties as JsonSchema;
    const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
    for (const [name, child] of Object.entries(properties)) {
      if (!required.has(name) && !isNullable(child as JsonSchema)) {
        throw new Error('Optional property must be nullable for strict OpenAI schemas: ' + name);
      }
    }
    result.required = Object.keys(properties);
    result.additionalProperties = false;
  }
  return result;
}

export function openAiImage(image: StoredImage): OpenAiContent {
  return {
    type: 'input_image',
    image_url: `data:${image.mime};base64,${Buffer.from(image.bytes).toString('base64')}`,
    detail: 'auto',
  };
}

/**
 * One forced function call through the OpenAI Responses API. The caller validates the returned
 * arguments with its own schema. Errors: 503 ai_unavailable, 504 ai_timeout, 422 invalid_ai_output.
 */
export async function openAiToolCall(args: {
  name: string;
  description: string;
  instructions: string;
  schema: z.ZodType;
  content: OpenAiContent[];
  signal: AbortSignal;
  maxOutputTokens?: number;
}): Promise<unknown> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) {
    logFailure(args.name, 'not_configured');
    throw new HttpError(503, 'ai_unavailable', 'OpenAI is not configured');
  }
  const model = process.env.OPENAI_MODEL?.trim() || defaultOpenAiModel;
  const parameters = strictJsonSchema(z.toJSONSchema(args.schema));
  let response: Response;
  try {
    response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        instructions: args.instructions,
        input: [{ role: 'user', content: args.content }],
        tools: [
          {
            type: 'function',
            name: args.name,
            description: args.description,
            parameters,
            strict: true,
          },
        ],
        tool_choice: { type: 'function', name: args.name },
        parallel_tool_calls: false,
        max_output_tokens: args.maxOutputTokens ?? 10_000,
        // Reasoning models reject temperature; GPT-4.x models read menus and bills more consistently at 0.1.
        ...(model.startsWith('gpt-4') ? { temperature: 0.1 } : {}),
        store: false,
      }),
      signal: args.signal,
    });
  } catch {
    if (args.signal.aborted) {
      logFailure(args.name, 'timeout');
      throw new HttpError(504, 'ai_timeout', 'AI request timed out');
    }
    logFailure(args.name, 'request_failed');
    throw new HttpError(503, 'ai_unavailable', 'OpenAI is unavailable; retry');
  }
  if (!response.ok) {
    logFailure(args.name, 'http_status', response.status);
    await response.body?.cancel().catch(() => undefined);
    throw new HttpError(503, 'ai_unavailable', 'OpenAI is unavailable; retry');
  }
  try {
    const data: unknown = await response.json();
    if (!isRecord(data) || data.status !== 'completed' || !Array.isArray(data.output)) throw new Error();
    const calls = data.output.filter((item) => isRecord(item) && item.type === 'function_call');
    const call = calls[0];
    if (calls.length !== 1 || !isRecord(call) || call.name !== args.name) throw new Error();
    if (typeof call.arguments !== 'string') throw new Error();
    return JSON.parse(call.arguments) as unknown;
  } catch {
    if (args.signal.aborted) {
      logFailure(args.name, 'timeout');
      throw new HttpError(504, 'ai_timeout', 'AI request timed out');
    }
    logFailure(args.name, 'invalid_output');
    throw new HttpError(422, 'invalid_ai_output', 'Invalid AI output');
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
