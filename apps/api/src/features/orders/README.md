# AI Order Management (OR-01–08, backend)

All endpoints require a Bearer JWT, active group membership and plan-scoped resource IDs.
Only the buyer may generate, edit, resolve or confirm; reads are available to active members.
Base path: `/api/plans/{planId}`.

| Method | Path                                        | Body                                                              |
| ------ | ------------------------------------------- | ----------------------------------------------------------------- |
| POST   | /orders/generate                            | —                                                                 |
| GET    | /orders                                     | —                                                                 |
| GET    | /orders/{orderId}                           | —                                                                 |
| POST   | /orders/{orderId}/items                     | `{memberId,menuItemId,quantity,optionIds,note?,clientRequestId?}` |
| PATCH  | /orders/{orderId}/items/{itemId}            | Partial item fields                                               |
| DELETE | /orders/{orderId}/items/{itemId}            | —                                                                 |
| PATCH  | /orders/{orderId}/ambiguities/{ambiguityId} | `one of `ADD`, `UPDATE`, `REMOVE`, `DISMISS` (see below)          |
| POST   | /orders/{orderId}/regenerate                | —                                                                 |
| POST   | /orders/{orderId}/confirm                   | `{expectedRevision}`                                              |
| GET    | /orders/{orderId}/merchant-view             | —                                                                 |

## Local synthetic chat preview

Set `AI_ORDER_TEST_MODE=true` in apps/api/.env.local, restart the development API.
The generate/regenerate endpoints use up to four active members of the selected plan, buyer first,
with stable aliases (Thành viên 1–4) and deterministic chat templates from the combined READY menus of the plan.
For a Highlands catalog (at least two of Phin Sữa Đá, Trà Sen Vàng and Freeze Trà Xanh), the fixed
11-message scenario tests shorthand, S/M/L, copying another member, changing a drink, cancelling a
cake without cancelling drinks, ordering multiple items, combo, ambiguity and unrelated chat.
The generic menu fixture remains available for other catalogs. The Highlands mock is a deterministic
fixture oracle, not evidence of Bedrock matching quality. The menu supplies all item IDs, option IDs
and prices; missing items or size options become ambiguities. The menu image does not list priced
toppings, so none are invented.
No hard-coded database UUIDs, no real chat, no fake plan messages, no database writes.
The result contains testMode:true, persisted:false, menuIds, messages, lines, ambiguities and subtotal.
Synthetic IDs are not foreign keys; they are only returned in the preview.
With AI_PROVIDER=mock the fixture runs without AWS; bedrock or openai (`OPENAI_API_KEY`, `OPENAI_MODEL`) calls the configured model with the same draft, review and repair passes, after the group AI consent check.
Test mode is rejected in NODE_ENV=production. It does not make the other endpoints fake:
those still use real persisted orders and ordinary authorization.

## Normal generation

Unset the flag or set false. Only USER messages from the plan and active members are used.
GR-06 is integrated through the shared requireAiConsent helper and the Prisma Group.aiConsent field
(migration 012). The group owner enables access with PATCH /api/groups/{groupId}/ai-consent.
No real chat is sent to AI without explicit stored true consent. Chat is written by
POST /api/plans/{planId}/messages and loaded directly from the same plan_messages table,
not via the paginated chat GET endpoint. General group chat and AI/SYSTEM messages are excluded.
Generation makes a new draft version, not an in-place edit. Full history is replayed to preserve
context; manual edits on earlier drafts are not automatically carried over. At most 200 messages,
100k serialized characters and 20 reservations per plan per rolling day. Concurrent generation
is rejected; stale reservations expire after five minutes. Menu and message snapshots plus
authorization/consent are checked again before persisting. Buyer access and consent are also rechecked before every Bedrock call (generation, verification and repair). Source IDs must reference real messages.
Generation/regeneration automatically loads every READY menu in the plan. Default body is {}. For an oversized history the buyer may explicitly choose a same-plan USER message with {fromMessageId, acknowledgeExcludedHistory:true}; this intentionally creates a new draft from that message onward, not an incremental merge. The start is stored and inherited by regenerate unless changed. Earlier orders are not carried forward. Never truncate automatically.
Every order version records its menu IDs in order_menus. Editing uses the linked menus; confirmation
requires that the current READY menu set still matches the generated version. Duplicate names across
menus require an explicit choice if the intended item is unclear. Prices and option snapshots come
from the matching menu item; money is returned as decimal VND strings.
Only ready drafts without a linked bill may be edited. Confirmation rejects open ambiguities,
empty orders, stale message cursors and invalid catalog prices. A newer confirmed order supersedes
the previous confirmed version; replacing a billed order is deferred to the bill revision flow.
Any new USER message conservatively marks the order stale. Merchant view groups identical item,
options, note and unit price; no AI call.

Migration 011 backfills order_menus from existing orders before dropping orders.menu_id. The mock provider is intentionally a limited fixture helper, not a
production natural-language model. Real Bedrock quality must be measured using issue #11 fixtures.
Chat and consent use the integrated Chat/Group Management contract (migrations 012 and 013).

## AI structured output

The versioned Vietnamese prompt in prompt.ts defines the input catalog, chronological chat interpretation,
member attribution, quantity/options, combos, ambiguity, source types and the exact build_order tool schema.
The root output contains only lines and needsChoice. Known details of unresolved requests are preserved in
question and conservative structured hints in requestDetails. The buyer supplies explicit quantity and option IDs for ADD/UPDATE.
Examples are synthetic. Zod and backend validation remain authoritative; the prompt does not guarantee
semantic matching accuracy, which requires real Bedrock evaluation.

Bedrock generation makes two bounded calls, plus at most one repair if review validation fails: build_order proposes a draft; review_order independently
replays the original chat and corrects it with a per-message coverage ledger. The backend checks coverage,
source ownership and chronology, and explicit S/M/L selection in simple single-line cases.
The backend derives isChanged from validated own CHANGE sources rather than rejecting redundant flag mismatches.
Correct semantic classification of those sources still depends on the model.
If a line has a missing named reference, an unknown reference ID or a reference after the request,
the line is excluded from pricing and replaced by a buyer confirmation with no guessed candidates.
Other valid lines remain. An invalid own REQUEST/CHANGE source still fails closed.
For a single explicitly requested S/M/L and an unambiguous catalog option, the backend selects that option
from the same item. Missing or non-unique requested sizes, foreign options, unknown items, and overlapping
duplicate lines become buyer confirmations. Identical repeated IDs are deduplicated; invalid suggested
candidate IDs are removed. A malformed preliminary proposal is discarded, and the independent review
reconstructs from the original chat. A malformed final review still fails closed. These checks do not prove
semantic matching of every request, especially multiple requests in one message.
Coverage of represented messages is derived from validated sources and needsChoice. Unrepresented messages
without a valid disposition (including obvious additions or updates/cancellations marked NON_ORDER) become buyer confirmations with
empty candidate lists instead of failing the entire generation. Unknown ledger IDs or exceeding the ambiguity
limit still fail closed. A missing disposition for unrelated chat may produce an extra confirmation.
Only the corrected lines and needsChoice reach normal validation/pricing/persistence. The internal ledger
is not persisted or returned. An invalid review triggers one repair using a fixed reason code (schema, source, coverage). If repair fails validation, the API returns 422 invalid_ai_review with
only the fixed reason, not model data; there is no fallback to the unreviewed draft. The mock provider remains a deterministic fixture helper.
The calls share a default 25-second inference deadline (AI_ORDER_TIMEOUT_MS, allowed 5000–120000 ms) with no SDK retries. Client cancellation propagates when the host exposes it; timeouts return 504 and failed reservations are cleaned up. The API remains synchronous and a host terminating the process can still leave a stale reservation. This adds
latency and token cost; semantic accuracy still needs real-provider evaluation.

## Credential handling

Order generation rejects configured secret values and recognized credential formats in chat, menu,
AI output and manually supplied order data. Existing order responses are checked as well. Errors
contain only fixed messages, never the rejected value. No request content, prompt, model output,
raw provider exception, authorization header or environment dump is logged by the order feature.
The shared HTTP error logger only emits allowlisted diagnostic metadata. Do not enable SDK HTTP
logging, Prisma query logging, Bedrock invocation logging or unredacted proxy logs. Detection of
arbitrary unknown secrets is not guaranteed; do not paste credentials into chat, menu or notes.

## Explicit request reconciliation

After a valid Bedrock review, a conservative deterministic pass normalizes accents and spacing,
resolves exact or unique word-prefix catalog names, checks shared name families, and reconstructs
simple named copies from a single earlier explicit request. Unknown earlier turns or later changes
prevent automatic reconstruction. The pass does not implement a general natural-language replay.
Ambiguous variants and missing sizes remain buyer confirmations; no catalog prices or IDs are invented.
It also removes a CHANGE source from a narrowly recognized cancellation of a different item that
explicitly keeps the current quantity unchanged. Existing persisted menus are never changed by this pass.

### Real chat smoke test

Apply migrations 011–015 using the guarded db:deploy if pending, set AI_ORDER_TEST_MODE=false and AI_PROVIDER=bedrock,
and restart the API. The group owner enables aiConsent; each member sends their own messages
using their own access token to POST /api/plans/{planId}/messages with { content }.
The buyer calls POST /api/plans/{planId}/orders/generate with an empty body or {}.
The response has testMode:false, persisted:true, provider:bedrock and order (including real source
message IDs, items, ambiguities, subtotal and lastProcessedMessageId). A new USER message makes
the draft stale; regenerate before confirmation. Revoking consent during inference prevents subsequent Bedrock calls and persistence once the
revocation is observed. It cannot recall a request already sent to Bedrock. The integration tests use disposable PostgreSQL and a mocked Bedrock
transport; they do not establish live Nova accuracy.

A standalone explicit Vietnamese size-only change is reconciled when exactly one earlier, single-unit
size-bearing line of the same member is identifiable, no other ambiguity or later substantive turn
exists, and the requested option exists. Other food, notes, and non-size options are retained.
Multiple possible targets remain unresolved. The change is recorded as a real CHANGE source.

## Safe ambiguity resolution and deployment

Resolve via PATCH /orders/{orderId}/ambiguities/{ambiguityId} with one explicit action:

- ADD: {action:"ADD",menuItemId,quantity,optionIds,note?}
- UPDATE: {action:"UPDATE",targetOrderItemId,menuItemId,quantity,optionIds,note?}
- REMOVE: {action:"REMOVE",targetOrderItemId}
- DISMISS: {action:"DISMISS"} (legacy {menuItemId:null} also accepted).

Quantity and optionIds must be provided for ADD/UPDATE, including [] for an item without options.
Sized items require an explicit SIZE. UPDATE preserves the existing note unless explicitly replaced,
updates the existing line and records CHANGE. REMOVE deletes the target, retains the resolution audit.
Target IDs must belong to the same order and member. Obvious standalone change/cancel messages cannot
be resolved as ADD. requestDetails contains conservative structured hints; null/unknown means the buyer
must verify. Do not treat hints as authorization. Older draft versions cannot be confirmed while a newer
READY, PENDING or non-expired PROCESSING draft exists; FAILED/expired versions do not block recovery.

Migration 014 adds nullable history_start_message_id and request_details. Existing migrations are unchanged.
Before migration 011 on an existing database: coordinate downtime, stop old API instances, verify backup,
set ORDER_SCHEMA_CUTOVER_APPROVED=true only during that deployment, run pnpm --filter api db:deploy with
correct environment, regenerate Prisma client, deploy all updated API instances, then remove the flag.
The deployment script checks the legacy orders.menu_id column and blocks unapproved cutovers; it cannot
make older binaries compatible with the multi-menu schema. Direct Prisma CLI bypasses the guard, so do not
use it for a shared database during rollout. A fresh database and already-migrated databases need no flag.

## Integrity rules

Only the newest usable draft may be edited or confirmed; a failed/expired attempt does not block an
older usable draft. Changing a line's member is a manual reassignment: old message sources are
removed, resolved linked ambiguities detached, and open linked ambiguities must be resolved first.
Confirmation validates existing source ownership and requires exactly one available SIZE for sized menu items, when at least one SIZE option is active. Disabled options are historical and never selectable.
AI lines missing a size after reconciliation become explicit choices; capacity exhaustion rejects
generation with 422 order_capacity_exceeded instead of returning incomplete READY output.
Merchant view includes menuGroups (menuId, merchantName, lines, subtotal) alongside the legacy flat
lines and total. Group by stable menu ID, not unverified merchant labels; multiple menus from one shop
remain separate sections. A missing menu association is rejected rather than guessed. No schema change.

## Follow-up review fixes

PENDING is an invalidated draft, not a live inference reservation; only non-expired PROCESSING blocks generation. PENDING does not expire or mask a confirmed order. Compound audits replay explicit named replacements, absolute quantity changes and cancellations before comparing final lines; unresolved mutations are anchored to the later request rather than offered as an ADD of the old item. Ambiguous natural-language references still require review.

POST /orders/{orderId}/items accepts optional UUID `clientRequestId`. New clients should generate one key per independent addition, reuse it for retry, and keep the payload identical (option order is immaterial). A replay returns the current order without another write, even if the original line was edited/deleted. Reusing the key with a different payload returns 409 idempotency_conflict. Simultaneous serializable requests can return a retryable 409; retry with the same key. Legacy requests without a key are not idempotent. Migration 015 persists retry keys independently of order items (deleted with the parent order). It adds no data rewrite. Do not use raw Prisma CLI to deploy to a shared database.

## Final-review integration contract (F12–F18)

All persisted order reads and mutations return an opaque `revision` SHA-256 snapshot token. POST confirm must send `{expectedRevision: order.revision}` from the content the buyer actually reviewed; missing/stale tokens on DRAFT return 409 `order_revision_conflict`. Refresh the order, display the changed values, and ask the buyer to confirm again. Do not automatically refresh and confirm. Repeating a successful confirm remains idempotent. Version refers to generation; revision covers content within a version, including menu repricing. New chat/menu-set changes still require regeneration. Plan detail returns `orderNeedsRegeneration` for stale READY/PENDING drafts. PENDING blocks older edits/confirm, but never concurrent generation.

Deterministic compound mismatches carry `requestDetails.repairMode` and an `orderItemId` when a unique existing line needs correction. Use UPDATE with that target, never ADD. If `repairMode=RECOVER`, no attributable payable line remains: ADD explicitly confirms the final missing item, with verified original/changed sources; related existing lines trigger 409 `order_recovery_conflict`. REVIEW means target is uncertain: use explicit correction/removal or dismiss after checking the draft. Duplicate merchant labels require a buyer choice unless a unique explicit merchant qualifier matches. Clear cancellations are audited independently of AI coverage; uncertain ones remain blocking choices. This is not a general natural-language replay engine.

Menu option replacement preserves stored selections, disables historical options and invalidates affected unbilled drafts instead of blocking catalog edits. Confirmed and billed snapshots are not repriced. Mobile handoff: reuse clientRequestId per addition, use `orderItemId` as target for linked choices, refresh on stale_order_version or order_revision_conflict, and send the exact viewed revision. Full draft/merchant UI is outside this PR.

## Follow-up F19–F20

The cancellation audit retains every catalog ID and own message ID in an explicit replacement chain. It removes exclusively attributable stale historical lines when a replacement chain is cancelled; mixed or competing provenance remains a blocking buyer choice. A separately sourced addition/reorder is not cancelled merely because its catalog ID matches. Review and deterministic reconstruction share explicit-request detection and quantity parsing, including multi-digit quantities and common units (ly, cốc, phần, cái, chén, tô, đĩa, suất, chai, lon, hộp, gói). Unmatched explicit requests require confirmation, not NON_ORDER. No additional inference or migration.

Deferred to separate PRs: F21 — mobile recovery UX for ambiguous/failed/stale orders; F22 — optimistic revision checks for manual edits and ambiguity resolution (confirmation already requires expectedRevision). CI mocks Bedrock transport; live Nova accuracy and latency must be evaluated separately.
