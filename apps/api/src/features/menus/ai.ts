import { BedrockRuntimeClient, ConverseCommand, type ContentBlock } from '@aws-sdk/client-bedrock-runtime';
import { z } from 'zod';
import { HttpError } from '@/lib/http';
import { openAiImage, openAiToolCall } from '@/lib/openai';
import type { StoredImage } from '@/lib/storage';
import { menuExtractionPrompt } from './prompt';
import { aiOutputSchema, itemSchema, name, optionKey, validateItem } from './schema';

const defaultModelId = 'global.amazon.nova-2-lite-v1:0';
const maxOutputTokens = 10_000;
const inferenceTimeoutMs = 60_000;
const knownStopReasons = new Set([
  'end_turn',
  'tool_use',
  'max_tokens',
  'stop_sequence',
  'guardrail_intervened',
  'content_filtered',
  'malformed_model_output',
  'malformed_tool_use',
  'model_context_window_exceeded',
]);
const safeSchemaFields = new Set([
  'merchantName',
  'items',
  'name',
  'description',
  'basePrice',
  'options',
  'optionType',
  'additionalPrice',
]);

// Log only controlled metadata: never raw model output, image bytes, errors or credentials.
function logInvalidOutput(error: z.ZodError) {
  console.warn('[moomoo]', {
    event: 'menu.ai',
    reason: 'schema_invalid',
    issueCount: error.issues.length,
    validationErrors: error.issues.slice(0, 10).map((issue) => ({
      code: issue.code,
      path: issue.path
        .map((part) => {
          if (typeof part === 'number') return part;
          return typeof part === 'string' && safeSchemaFields.has(part) ? part : '?';
        })
        .join('.'),
      ...(issue.code === 'invalid_type' ? { expected: issue.expected } : {}),
    })),
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const optionTypes = ['SIZE', 'TOPPING', 'CUSTOMIZATION'] as const;
const optionalName = name.nullable().catch(null);
const shortDescription = z.string().normalize('NFC').max(1000).nullable();

// Accept a price only when it reads as one exact VND amount: 45000, "45000", "45.000", "45.000đ", "45,000 VND".
// Units that change the amount ("45k") and bare thousands ("45" on a "đơn vị 1.000 VND" menu) stay rejected.
function normalizePrice(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const match = /^(-?)(\d{1,3}(?:[.,]\d{3})+|\d{1,10})\s*(?:đ|₫|vnd|vnđ)?$/i.exec(value.trim());
  return match ? Number(match[1] + match[2].replace(/[.,]/g, '')) : value;
}

function normalizeOptionType(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const upper = value.trim().toUpperCase();
  return optionTypes.find((type) => type === upper) ?? value;
}

function normalizeOption(option: unknown): unknown {
  if (!isRecord(option)) return option;
  return {
    optionType: normalizeOptionType(option.optionType),
    name: option.name,
    additionalPrice: normalizePrice(option.additionalPrice),
  };
}

function normalizeDescription(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (!text) return null;
  return [...text].slice(0, 1000).join('');
}

// Keep one copy of an option repeated with the same type, name and price. A repeat with a
// different price is a real conflict and is left for validation to reject.
function dedupeOptions(options: unknown[]): unknown[] {
  const seen = new Set<string>();
  return options.filter((option) => {
    if (!isRecord(option) || typeof option.name !== 'string' || typeof option.optionType !== 'string')
      return true;
    const key =
      optionKey({ optionType: option.optionType, name: option.name }) + ':' + String(option.additionalPrice);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Repair only what has one certain meaning. Unknown fields are dropped; prices and names are never guessed.
function normalizeAIOutput(value: unknown): unknown {
  if (!isRecord(value) || !Array.isArray(value.items)) return value;
  return {
    merchantName: optionalName.parse(value.merchantName ?? null),
    items: value.items.map((item: unknown) => {
      if (!isRecord(item)) return item;
      return {
        name: item.name,
        description: shortDescription.safeParse(normalizeDescription(item.description)).data ?? null,
        basePrice: normalizePrice(item.basePrice),
        options:
          item.options === undefined || item.options === null
            ? []
            : Array.isArray(item.options)
              ? dedupeOptions(item.options.map(normalizeOption))
              : item.options,
      };
    }),
  };
}

export interface MenuReader {
  readMenu(images: StoredImage[]): Promise<unknown>;
}

class MockMenuReader implements MenuReader {
  async readMenu(): Promise<unknown> {
    return {
      merchantName: 'Menu mẫu',
      items: [
        {
          name: 'Trà sữa truyền thống',
          description: null,
          basePrice: 35000,
          options: [
            { optionType: 'SIZE', name: 'L', additionalPrice: 10000 },
            { optionType: 'TOPPING', name: 'Trân châu', additionalPrice: 5000 },
          ],
        },
      ],
    };
  }
}

class BedrockMenuReader implements MenuReader {
  async readMenu(images: StoredImage[]) {
    const client = new BedrockRuntimeClient({
      region: process.env.APP_REGION ?? 'ap-southeast-1',
      maxAttempts: 1,
    });
    const content: ContentBlock[] = images.map((image) => ({
      image: {
        format: image.mime === 'image/jpeg' ? 'jpeg' : image.mime === 'image/png' ? 'png' : 'webp',
        source: { bytes: image.bytes },
      },
    }));
    content.push({ text: 'Đọc toàn bộ ảnh và gọi read_menu đúng một lần theo system prompt và schema.' });
    try {
      const output = await client.send(
        new ConverseCommand({
          modelId: process.env.BEDROCK_MODEL_ID ?? defaultModelId,
          system: [{ text: menuExtractionPrompt }],
          messages: [{ role: 'user', content }],
          inferenceConfig: { maxTokens: maxOutputTokens, temperature: 0.1 },
          toolConfig: {
            tools: [
              {
                toolSpec: {
                  name: 'read_menu',
                  description: 'Trích xuất tên món tiếng Việt, mô tả, giá VND và tùy chọn từ menu',
                  inputSchema: { json: JSON.parse(JSON.stringify(z.toJSONSchema(aiOutputSchema))) },
                },
              },
            ],
            toolChoice: { tool: { name: 'read_menu' } },
          },
        }),
        { abortSignal: AbortSignal.timeout(inferenceTimeoutMs) },
      );
      const calls = output.output?.message?.content?.filter((block) => block.toolUse?.name === 'read_menu');
      if (output.stopReason !== 'tool_use' || calls?.length !== 1) {
        console.warn('[moomoo]', {
          event: 'menu.ai',
          reason: 'tool_output_invalid',
          stopReason: knownStopReasons.has(output.stopReason ?? '') ? output.stopReason : 'unknown',
          inputTokens: output.usage?.inputTokens,
          outputTokens: output.usage?.outputTokens,
          toolUseCount: calls?.length ?? 0,
        });
        throw new HttpError(422, 'menu_unreadable', 'Could not read menu; try another image or enter text');
      }
      return calls[0].toolUse?.input;
    } catch (error) {
      if (error instanceof HttpError) throw error;
      console.warn('[moomoo]', {
        event: 'menu.ai',
        reason:
          error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name)
            ? 'inference_timeout'
            : 'inference_failed',
      });
      throw new HttpError(503, 'ai_unavailable', 'Menu AI is unavailable; try again or enter text');
    } finally {
      client.destroy();
    }
  }
}

class OpenAiMenuReader implements MenuReader {
  async readMenu(images: StoredImage[]) {
    try {
      return await openAiToolCall({
        name: 'read_menu',
        description: 'Trích xuất tên món tiếng Việt, mô tả, giá VND và tùy chọn từ menu',
        instructions: menuExtractionPrompt,
        schema: aiOutputSchema,
        content: [
          ...images.map(openAiImage),
          {
            type: 'input_text',
            text: 'Đọc toàn bộ ảnh và gọi read_menu đúng một lần theo system prompt và schema.',
          },
        ],
        signal: AbortSignal.timeout(inferenceTimeoutMs),
        maxOutputTokens: maxOutputTokens,
      });
    } catch (error) {
      if (error instanceof HttpError && error.code === 'invalid_ai_output') {
        throw new HttpError(422, 'menu_unreadable', 'Could not read menu; try another image or enter text');
      }
      throw new HttpError(503, 'ai_unavailable', 'Menu AI is unavailable; try again or enter text');
    }
  }
}

const readers = { mock: MockMenuReader, bedrock: BedrockMenuReader, openai: OpenAiMenuReader } as const;

export async function readMenu(images: StoredImage[]) {
  const provider = process.env.AI_PROVIDER ?? 'bedrock';
  if (!Object.hasOwn(readers, provider)) {
    throw new HttpError(503, 'ai_unavailable', 'Menu AI is not configured');
  }
  const reader = new readers[provider as keyof typeof readers]();
  const parsed = aiOutputSchema.safeParse(normalizeAIOutput(await reader.readMenu(images)));
  if (!parsed.success) {
    logInvalidOutput(parsed.error);
    throw new HttpError(422, 'menu_unreadable', 'Could not read menu; try another image or enter text');
  }
  if (!parsed.data.items.length) {
    console.warn('[moomoo]', { event: 'menu.ai', reason: 'no_items', itemCount: 0 });
    throw new HttpError(422, 'menu_unreadable', 'Could not read menu; try another image or enter text');
  }
  try {
    return {
      merchantName: parsed.data.merchantName,
      items: parsed.data.items.map((item) => validateItem(itemSchema.parse(item))),
      provider,
    };
  } catch {
    console.warn('[moomoo]', {
      event: 'menu.ai',
      reason: 'invalid_prices_or_options',
      itemCount: parsed.data.items.length,
    });
    throw new HttpError(422, 'menu_unreadable', 'Menu contains invalid prices or options');
  }
}
