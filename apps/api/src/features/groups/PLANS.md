# Chat, plans, and AI consent

Every endpoint requires a valid Bearer JWT and active group membership; responses are private
and non-cacheable. Group members may create plans; the creator is initially the buyer.
The client cannot supply the creator, buyer, group ID in the body, or lifecycle status.

- POST /api/groups/{groupId}/plans — accepts `title`, optional `openingMessage`, and optional UUID `clientRequestId` for retry. Returns the plan with 201. Creates a group chat plan card and writes the opening message to the plan chat in the same transaction.
- GET /api/groups/{groupId}/plans — 200 `{ plans: [...] }`, most recent activity first.
- GET /api/plans/{planId} — 200 with the current stage, group label, caller membership, plan message count, and AI consent.

Plan response includes id, groupId, createdByMemberId, buyerMemberId, title, status, stage,
createdAt, updatedAt and lastActivityAt. The stored status is ACTIVE, COMPLETED or CANCELLED.
Stage is computed from current menu, order and bill records (NO_MENU, ORDERING, ORDER_CONFIRMED,
BILL_ADDED, BILL_CONFIRMED). Last activity includes plan chat, menu, images, order, bill and
payment requests. An active DRAFT bill takes
precedence over confirmed bills; BILL_CONFIRMED means every non-superseded bill is confirmed.
Menu item changes touch the parent menu timestamp. Plan listing batches child timestamp aggregates
by planId and reads them in the same transaction.

Use the returned plan ID for Menu Management and plan chat.

Invalid title or unsupported body fields return 400, invalid/missing JWT returns 401, non-members
return 403, invalid or missing plan ID returns 404. See the menu README for file upload.

## Chat

Both `/api/groups/{groupId}/messages` and `/api/plans/{planId}/messages` support GET and POST. GET returns the newest page of up to 40 messages in chronological order. Pass `before=<id>` to load older history or `after=<id>` to poll forward. Use `olderCursor` to page backward. If `hasMoreAfter` is true, immediately fetch the next page using the last returned message's ID. Cursors belong to their conversation.

For live updates, pass `wait=1` on a forward request. If the cursor is current or the chat is empty, the server waits up to ten seconds for a committed insert. It checks durable history after subscribing and again before responding. `live: false` means the app should retry after a short delay. Use a direct or session-pooler `DIRECT_URL` for the server-side listener. Normal Prisma requests continue to use `DATABASE_URL`.

The design separates message submission from live delivery, using HTTP long polling for delivery. Each response is ordinary JSON, which fits Amplify's Next.js API routes. [Slack Engineering](https://slack.engineering/real-time-messaging/) · [Meta Engineering](https://engineering.fb.com/2008/05/13/web/facebook-chat/) · [Amplify hosting support](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-amplify-support.html)

POST accepts `content` (1–2,000 characters after trimming) and optional UUID `clientMessageId`. Retry with the same ID and content to reuse the existing message. Clients send user messages. The server creates group plan cards. Closed plans retain read access and reject new messages. Reading the initial group page or polling forward updates the caller's group read marker.

## AI consent

Group and plan detail expose `aiConsent`. It defaults to false for new and existing groups. The group owner may call `PATCH /api/groups/{groupId}/ai-consent` with `{ "aiConsent": true }` or `{ "aiConsent": false }`. Plan detail exposes `canChangeAiConsent` so Android can show the right prompt. AI Order uses the shared `requireAiConsent` server-side check on Prisma `Group.aiConsent` (`groups.ai_consent`) and reports `ai_consent_required` when access is disabled. Order generation reads the plan's persisted USER messages directly, rather than the paginated chat endpoint.

## Order generation state

Plan detail also returns `orderId`, `orderVersion`, `orderStatus` and `orderProcessingStatus`
for the latest non-superseded order (all null before generation). Only DRAFT/READY can be reviewed.
PENDING means the menu invalidated a draft and the buyer can regenerate immediately; PROCESSING means wait; FAILED means retry. Only PROCESSING reservations expire. An expired draft reservation (five minutes) is
reported as FAILED on read without a database write; the next generation reclaims it. Android
polls Plan detail, including after uncertain POST outcomes, and does not automatically re-submit.
The generation POST is still synchronous; Android uses a separate 180-second request/socket budget
for it while normal requests retain the existing 15-second request timeout.

The latest generation attempt is separate from the active plan stage. FAILED or expired drafts do
not mask an earlier confirmed order. `confirmedOrderId` and `confirmedOrderVersion` identify the
current official order, even while a newer attempt is running or has failed. The existing orderId,
orderVersion, orderStatus and orderProcessingStatus still describe the latest attempt for polling.

A PENDING draft is not reviewable, does not block regeneration or expire to FAILED, and does not mask an earlier confirmed order. The status projection still reports the latest attempt for polling.

`orderNeedsRegeneration` is true for PENDING or READY drafts whose last USER-message cursor or ready-menu set no longer matches. Mobile must show retry/regenerate rather than review. PENDING blocks edit/confirm of older drafts, not generation. The official confirmed order still survives a failed or invalidated later attempt.
