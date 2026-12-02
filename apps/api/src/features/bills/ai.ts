import { BedrockRuntimeClient, ConverseCommand, type ContentBlock } from '@aws-sdk/client-bedrock-runtime';
import { z } from 'zod';
import { HttpError } from '@/lib/http';
import { openAiImage, openAiToolCall, type OpenAiContent } from '@/lib/openai';
import type { StoredImage } from '@/lib/storage';
import { assertCredentialFree } from '@/features/orders';
import { aiReceiptSchema, suggestionsSchema, type Receipt } from './schema';
import { completeReceipt } from './complete-receipt';
import { normalizeGroundedSuggestions, normalizeReceiptOutput } from './normalize';
import { billExtractionPrompt, billReconciliationPrompt } from './prompt';
import { mockSuggestions, type ExpectedItem } from './reconcile';

const toolDescriptions = {
  read_bill: 'Extract visible receipt fields',
  match_bill: 'Propose matching order IDs',
} as const;
type ToolName = keyof typeof toolDescriptions;

function invalidBill(): never {
  throw new HttpError(422, 'bill_ai_invalid', 'Could not read bill data; retry or enter manually');
}

async function invokeOpenAi<T>(
  name: ToolName,
  prompt: string,
  content: OpenAiContent[],
  schema: z.ZodType<T>,
  normalize: (value: unknown) => unknown,
) {
  let raw: unknown;
  try {
    raw = await openAiToolCall({
      name,
      description: toolDescriptions[name],
      instructions: prompt,
      schema,
      content,
      signal: AbortSignal.timeout(60_000),
      maxOutputTokens: 8000,
    });
  } catch (error) {
    if (error instanceof HttpError && error.code === 'invalid_ai_output') invalidBill();
    throw new HttpError(503, 'ai_unavailable', 'Bill AI is unavailable; retry or enter manually');
  }
  const result = schema.safeParse(normalize(raw));
  if (!result.success) invalidBill();
  assertCredentialFree(result.data);
  return result.data;
}

async function invokeBedrock<T>(
  name: ToolName,
  prompt: string,
  content: ContentBlock[],
  schema: z.ZodType<T>,
  normalize: (value: unknown) => unknown,
) {
  const client = new BedrockRuntimeClient({
    region: process.env.APP_REGION ?? 'ap-southeast-1',
    maxAttempts: 1,
  });
  try {
    const response = await client.send(
      new ConverseCommand({
        modelId: process.env.BEDROCK_MODEL_ID ?? 'global.amazon.nova-2-lite-v1:0',
        system: [{ text: prompt }],
        messages: [{ role: 'user', content }],
        inferenceConfig: { maxTokens: 8000, temperature: 0.1 },
        toolConfig: {
          tools: [
            {
              toolSpec: {
                name,
                description: toolDescriptions[name],
                inputSchema: { json: JSON.parse(JSON.stringify(z.toJSONSchema(schema))) },
              },
            },
          ],
          toolChoice: { tool: { name } },
        },
      }),
      { abortSignal: AbortSignal.timeout(60_000) },
    );
    const calls = response.output?.message?.content?.filter((block) => block.toolUse);
    const call = calls?.[0]?.toolUse;
    const result = schema.safeParse(normalize(call?.input));
    if (response.stopReason !== 'tool_use' || calls?.length !== 1 || call?.name !== name || !result.success) {
      invalidBill();
    }
    assertCredentialFree(result.data);
    return result.data;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(503, 'ai_unavailable', 'Bill AI is unavailable; retry or enter manually');
  } finally {
    client.destroy();
  }
}

function provider() {
  const value = process.env.AI_PROVIDER ?? 'bedrock';
  if (value !== 'bedrock' && value !== 'mock' && value !== 'openai') {
    throw new HttpError(503, 'ai_unavailable', 'AI is not configured');
  }
  if (value === 'mock' && process.env.NODE_ENV === 'production') {
    throw new HttpError(503, 'ai_unavailable', 'Mock bill AI is disabled in production');
  }
  return value;
}

export async function readReceipt(image: StoredImage): Promise<Receipt> {
  const selected = provider();
  if (selected === 'mock') {
    return {
      merchantName: 'MOCK receipt',
      billNumber: null,
      subtotal: 35000,
      totalDiscount: 0,
      totalFee: 0,
      totalAmount: 35000,
      items: [{ itemName: 'Trà sữa truyền thống', quantity: 1, unitPrice: 35000, totalAmount: 35000 }],
    };
  }
  const instruction = 'Extract this receipt using read_bill.';
  if (selected === 'openai') {
    const extracted = await invokeOpenAi(
      'read_bill',
      billExtractionPrompt,
      [openAiImage(image), { type: 'input_text', text: instruction }],
      aiReceiptSchema,
      normalizeReceiptOutput,
    );
    return completeReceipt(extracted);
  }
  const extracted = await invokeBedrock(
    'read_bill',
    billExtractionPrompt,
    [
      {
        image: {
          format: image.mime === 'image/jpeg' ? 'jpeg' : image.mime === 'image/png' ? 'png' : 'webp',
          source: { bytes: image.bytes },
        },
      },
      { text: instruction },
    ],
    aiReceiptSchema,
    normalizeReceiptOutput,
  );
  return completeReceipt(extracted);
}

export async function suggestReceiptMatches(receipt: Receipt, order: ExpectedItem[]) {
  const selected = provider();
  if (selected === 'mock') return mockSuggestions(receipt, order);
  const data = {
    receipt: receipt.items.map((item, billIndex) => ({ billIndex, ...item })),
    order: order
      .filter((item) => item.remaining > 0)
      .map((item) => ({
        id: item.id,
        itemName: item.itemName,
        menuItemId: item.menuItemId ?? null,
        selectedOptions: item.selectedOptions ?? [],
        quantity: item.remaining,
        unitPrice: item.unitPrice.toString(),
      })),
  };
  assertCredentialFree(data);
  if (JSON.stringify(data).length > 100_000) {
    throw new HttpError(422, 'bill_ai_limit', 'Bill AI input is too large');
  }
  const text = JSON.stringify(data);
  const activeOrderIds = new Set(data.order.map((item) => item.id));
  const normalize = (raw: unknown) => normalizeGroundedSuggestions(raw, receipt.items.length, activeOrderIds);
  const result =
    selected === 'openai'
      ? await invokeOpenAi(
          'match_bill',
          billReconciliationPrompt,
          [{ type: 'input_text', text }],
          suggestionsSchema,
          normalize,
        )
      : await invokeBedrock(
          'match_bill',
          billReconciliationPrompt,
          [{ text }],
          suggestionsSchema,
          normalize,
        );
  return result.suggestions;
}
