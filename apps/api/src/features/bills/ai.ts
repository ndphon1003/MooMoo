import { BedrockRuntimeClient, ConverseCommand, type ContentBlock } from '@aws-sdk/client-bedrock-runtime';
import { z } from 'zod';
import { HttpError } from '@/lib/http';
import type { StoredImage } from '@/lib/storage';
import { assertCredentialFree } from '@/features/orders';
import { aiReceiptSchema, receiptSchema, suggestionsSchema, type Receipt } from './schema';
import { billExtractionPrompt, billReconciliationPrompt } from './prompt';
import type { ExpectedItem } from './reconcile';

async function invoke<T>(name: string, prompt: string, content: ContentBlock[], schema: z.ZodType<T>) {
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
                description: name === 'read_bill' ? 'Extract visible receipt fields' : 'Propose matching order IDs',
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
    const result = schema.safeParse(call?.input);
    if (response.stopReason !== 'tool_use' || calls?.length !== 1 || call?.name !== name || !result.success) {
      throw new HttpError(422, 'bill_ai_invalid', 'Could not read bill data; retry or enter manually');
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
  if (value !== 'bedrock' && value !== 'mock')
    throw new HttpError(503, 'ai_unavailable', 'AI is not configured');
  if (value === 'mock' && process.env.NODE_ENV === 'production') {
    throw new HttpError(503, 'ai_unavailable', 'Mock bill AI is disabled in production');
  }
  return value;
}

export async function readReceipt(image: StoredImage): Promise<Receipt> {
  if (provider() === 'mock') {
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
  const extracted = await invoke(
    'read_bill',
    billExtractionPrompt,
    [
      {
        image: {
          format: image.mime === 'image/jpeg' ? 'jpeg' : image.mime === 'image/png' ? 'png' : 'webp',
          source: { bytes: image.bytes },
        },
      },
      { text: 'Extract this receipt using read_bill.' },
    ],
    aiReceiptSchema,
  );
  const complete = receiptSchema.safeParse(extracted);
  if (!complete.success) {
    throw new HttpError(
      422,
      'bill_unreadable',
      'Receipt is incomplete; retry with a clear photo or enter manually',
    );
  }
  return complete.data;
}

export async function suggestReceiptMatches(receipt: Receipt, order: ExpectedItem[]) {
  if (provider() === 'mock') return [];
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
  if (JSON.stringify(data).length > 100_000)
    throw new HttpError(422, 'bill_ai_limit', 'Bill AI input is too large');
  const result = await invoke(
    'match_bill',
    billReconciliationPrompt,
    [{ text: JSON.stringify(data) }],
    suggestionsSchema,
  );
  return result.suggestions;
}
