# Plan Management (CP-02 / CP-03, backend only)

Every endpoint requires a valid Bearer JWT and active group membership; responses are private
and non-cacheable. Group members may create plans; the creator is initially the buyer.
The client cannot supply the creator, buyer, group ID in the body, or lifecycle status.

- POST /api/groups/{groupId}/plans — JSON `{ "title": "Ăn trưa" }`; 201 with plan object.
- GET /api/groups/{groupId}/plans — 200 `{ plans: [...] }`, most recent activity first.
- GET /api/plans/{planId} — 200 with plan object, including its current stage.

Plan response includes id, groupId, createdByMemberId, buyerMemberId, title, status, stage,
createdAt, updatedAt and lastActivityAt. The stored status is ACTIVE, COMPLETED or CANCELLED.
Stage is computed from current menu, order and bill records (NO_MENU, ORDERING, ORDER_CONFIRMED,
BILL_ADDED, BILL_CONFIRMED). Last activity includes the plan, menu, images, order, bill and
payment requests. It does not include chat activity in this scope. An active DRAFT bill takes
precedence over confirmed bills; BILL_CONFIRMED means every non-superseded bill is confirmed.
Menu item changes touch the parent menu timestamp. Plan listing batches child timestamp aggregates
by planId (five aggregate queries total for a nonempty list), preserving the read transaction.

Use the id returned from POST as planId in the Menu Management routes. No migration needed.
Chat cards and optional opening messages are intentionally deferred to Chat Management, as are
CP-05 detailed nextStep, plan lifecycle mutations and buyer reassignment. No chat rows are written.

Invalid title or unsupported body fields return 400, invalid/missing JWT returns 401, non-members
return 403, invalid or missing plan ID returns 404. See the menu README for file upload.
