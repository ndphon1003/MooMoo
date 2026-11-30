import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { z } from 'zod';
import { HttpError } from '@/lib/http';
import { openAiToolCall } from '@/lib/openai';
import { orderPrompt } from './prompt';
import { assertCredentialFree } from './credential-guard';
import { outputSchema, parseOutput, type Output } from './schema';
import type { CatalogItem } from './pricing';
import { normalizeOrderOutput } from './normalize';
import { InvalidReviewError, repairInstructions, reviewPrompt, reviewSchema, validateReview } from './review';
import { highlandsMessages, isHighlandsCatalog, mockHighlands } from './highlands-fixture';
import { reconcileExplicitRequests, requireGeneratedSizes } from './reconcile';

export type Message = { id: string; memberId: string; content: string; createdAt: string };
export type OrderInput = {
  catalog: CatalogItem[];
  members: { id: string; name: string }[];
  messages: Message[];
};

// A deterministic fixture using the selected menu and real member IDs, but no real chat or names.
export function fixtureChat(catalog: CatalogItem[], memberIds: string[]): OrderInput {
  const first = catalog[0];
  if (!first || !memberIds.length) throw new HttpError(422, 'empty_menu', 'No available menu items');
  const second = catalog[1] ?? first;
  const members = memberIds.slice(0, 4).map((id, i) => ({ id, name: 'Thành viên ' + (i + 1) }));
  const messages: Message[] = [];
  if (isHighlandsCatalog(catalog)) return highlandsMessages({ catalog, members, messages });
  const add = (i: number, content: string) => {
    messages.push({
      id: 'fixture-' + (messages.length + 1),
      memberId: members[i].id,
      content,
      createdAt: new Date(Date.UTC(2026, 0, 1, 12, messages.length)).toISOString(),
    });
  };
  add(0, 'Cho tôi một ' + first.name);
  if (members.length > 1) add(1, 'Tôi giống Thành viên 1');
  if (members.length > 2) add(2, 'Cho tôi hai ' + second.name);
  if (members.length > 3) add(3, 'Cho tôi một ' + first.name);
  if (second.id !== first.id) add(0, 'Thôi đổi sang ' + second.name);
  return { catalog, members, messages };
}

function mockOrder(data: OrderInput): Output {
  const lines: Output['lines'] = [];
  const needsChoice: Output['needsChoice'] = [];
  for (const message of data.messages) {
    const text = message.content.toLocaleLowerCase('vi');
    const previous = lines.find((line) => line.memberId === message.memberId);
    const reference = data.members.find((member) => text.includes('giống ' + member.name.toLowerCase()));
    const referenced = reference && lines.find((line) => line.memberId === reference.id);
    const matches = data.catalog.filter((item) => text.includes(item.name.toLocaleLowerCase('vi')));
    matches.sort((a, b) => b.name.length - a.name.length);
    const best = matches.filter((item) => item.name.length === matches[0]?.name.length);
    const item = best[0];
    if ((!item || best.length > 1) && !referenced) {
      needsChoice.push({
        memberId: message.memberId,
        sourceMessageId: message.id,
        question: 'Cần xác nhận món',
        candidateMenuItemIds: (best.length ? best : data.catalog).slice(0, 20).map((entry) => entry.id),
      });
      continue;
    }
    const changed = !!previous && text.includes('đổi');
    const line: Output['lines'][number] = {
      memberId: message.memberId,
      menuItemId: referenced?.menuItemId ?? item.id,
      quantity: text.includes('hai ') ? 2 : 1,
      optionIds: referenced?.optionIds ?? [],
      isChanged: changed,
      sources: [
        ...(changed && previous ? previous.sources : []),
        ...(referenced
          ? referenced.sources.map((entry) => ({ ...entry, sourceType: 'REFERENCE' as const }))
          : []),
        { messageId: message.id, sourceType: changed ? 'CHANGE' : 'REQUEST' },
      ],
    };
    line.sources = [...new Map(line.sources.map((source) => [source.messageId, source])).values()];
    if (changed && previous) lines.splice(lines.indexOf(previous), 1);
    lines.push(line);
  }
  return { lines, needsChoice };
}

export async function buildOrder(
  data: OrderInput,
  beforeInference?: () => Promise<void>,
  signal?: AbortSignal,
) {
  assertCredentialFree(data);
  if (signal?.aborted) throw new HttpError(408, 'order_request_cancelled', 'Order request was cancelled');
  const provider = process.env.AI_PROVIDER ?? 'bedrock';
  if (provider === 'mock') {
    const isHighlands = data.messages.length > 0 && data.messages.every((m) => m.id.startsWith('highlands-'));
    const output = requireGeneratedSizes(
      data,
      parseOutput(isHighlands ? mockHighlands(data) : mockOrder(data)),
    );
    assertCredentialFree(output);
    return { output, provider };
  }
  if (provider !== 'bedrock' && provider !== 'openai') {
    throw new HttpError(503, 'ai_unavailable', 'Order AI is not configured');
  }
  const client =
    provider === 'bedrock'
      ? new BedrockRuntimeClient({ region: process.env.APP_REGION ?? 'ap-southeast-1', maxAttempts: 1 })
      : null;
  const configured = Number(process.env.AI_ORDER_TIMEOUT_MS ?? 25000);
  const timeoutMs =
    Number.isSafeInteger(configured) && configured >= 5000 && configured <= 120000 ? configured : 25000;
  const deadline = AbortSignal.timeout(timeoutMs);
  const abort = signal ? AbortSignal.any([deadline, signal]) : deadline;
  function checkDeadline() {
    if (signal?.aborted) throw new HttpError(408, 'order_request_cancelled', 'Order request was cancelled');
    if (deadline.aborted) throw new HttpError(504, 'order_ai_timeout', 'Order AI timed out; retry');
  }
  try {
    async function infer(name: string, system: string, schema: z.ZodType, payload: unknown) {
      assertCredentialFree(payload);
      checkDeadline();
      await beforeInference?.();
      checkDeadline();
      if (!client) {
        let raw: unknown;
        try {
          raw = await openAiToolCall({
            name,
            description: 'Return the structured order according to the supplied contract',
            instructions: system,
            schema,
            content: [{ type: 'input_text', text: JSON.stringify(payload) }],
            signal: abort,
          });
        } catch (error) {
          checkDeadline();
          throw error;
        }
        checkDeadline();
        assertCredentialFree(raw);
        return raw;
      }
      const response = await client.send(
        new ConverseCommand({
          modelId: process.env.BEDROCK_MODEL_ID ?? 'global.amazon.nova-2-lite-v1:0',
          system: [{ text: system }],
          messages: [{ role: 'user', content: [{ text: JSON.stringify(payload) }] }],
          inferenceConfig: { maxTokens: 10000, temperature: 0.1 },
          toolConfig: {
            tools: [
              {
                toolSpec: {
                  name,
                  description: 'Return the structured order according to the supplied contract',
                  inputSchema: { json: JSON.parse(JSON.stringify(z.toJSONSchema(schema))) },
                },
              },
            ],
            toolChoice: { tool: { name } },
          },
        }),
        { abortSignal: abort },
      );
      checkDeadline();
      const calls = response.output?.message?.content?.filter((block) => block.toolUse);
      if (response.stopReason !== 'tool_use' || calls?.length !== 1 || calls[0].toolUse?.name !== name) {
        throw new HttpError(422, 'invalid_ai_output', 'Could not generate order');
      }
      const raw = calls[0].toolUse?.input;
      assertCredentialFree(raw);
      return raw;
    }

    let draft: Output;
    try {
      draft = parseOutput(
        normalizeOrderOutput(await infer('build_order', orderPrompt, outputSchema, data), data),
      );
    } catch (error) {
      if (!(error instanceof HttpError) || error.code !== 'invalid_ai_output') throw error;
      // A malformed proposal is not used. The independent review can reconstruct from the original input.
      draft = { lines: [], needsChoice: [] };
    }
    const reviewPayload = { ...data, proposedOrder: draft };
    const reviewed = normalizeOrderOutput(
      await infer('review_order', reviewPrompt, reviewSchema, reviewPayload),
      data,
      true,
    );
    try {
      return {
        output: requireGeneratedSizes(data, reconcileExplicitRequests(data, validateReview(data, reviewed))),
        provider,
      };
    } catch (error) {
      if (!(error instanceof InvalidReviewError)) throw error;
      // One repair attempt with a bounded, non-sensitive reason. Do not log raw output or fall back.
      const repairPrompt = reviewPrompt + repairInstructions;
      const previous = reviewSchema.safeParse(reviewed);
      const proposedOrder = previous.success
        ? { lines: previous.data.lines, needsChoice: previous.data.needsChoice }
        : draft;
      const repaired = normalizeOrderOutput(
        await infer('review_order', repairPrompt, reviewSchema, {
          ...data,
          proposedOrder,
          validationReason: error.reason,
        }),
        data,
        true,
      );
      return {
        output: requireGeneratedSizes(data, reconcileExplicitRequests(data, validateReview(data, repaired))),
        provider,
      };
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    checkDeadline();
    throw new HttpError(503, 'ai_unavailable', 'Order AI unavailable; retry');
  } finally {
    client?.destroy();
  }
}
