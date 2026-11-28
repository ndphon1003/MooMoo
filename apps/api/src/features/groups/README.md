# Group Management (GR-01–06)

Authenticated with `Authorization: Bearer <accessToken>` like the users endpoints.

| Method | Path            | Body / response                                                                        |
| ------ | --------------- | -------------------------------------------------------------------------------------- |
| POST   | /api/groups     | name (1–100), description?, memberPhoneNumbers? (≤ 49); 201 with the group and members |
| GET    | /api/groups     | `{ groups }`: the caller's active groups, most recent activity first (GR-02)           |
| GET    | /api/groups/:id | one group for 02 Trang nhóm: members, balance, plans, recent activity (GR-02)          |

The creator is always the first member, with role `OWNER`; everyone else joins as `MEMBER`.
Phone numbers accept `0912345678` or `+84912345678` and are deduplicated; the creator's own
number is ignored. If any number has no account, nothing is created and the API returns
404 `member_not_found` listing the unknown numbers. Demo accounts count as unknown outside
demo mode. The list leaves out archived demo groups. Invite links are GR-03.

`/api/groups/people` feeds the member picker when creating a group. There is no friends table:
knowing someone means being in an active group together. Sorted by shared groups, capped at 50.

## GR-02: group list and group page

Each `GET /api/groups` row has `role`, `memberCount`, `members` (first three, for the stacked
avatars), the caller's `receivable` / `payable` in that group (strings of whole đồng, netted
pairwise from `v_user_balances`, confirmed bills only), `settled` (the group has confirmed bills
and nothing is owed: "Đã xong"), `unreadCount` (group messages after the caller's `last_read_at`,
not their own), `lastMessage` `{ type, content, senderName, createdAt }` and `lastActivityAt`.
Rows are sorted by `lastActivityAt` (latest message, else creation). `POST /api/groups` returns
the same fields so the app can put the new group straight into the list.

`GET /api/groups/:id` returns the same balance fields plus `myMemberId`, every active member,
`plans` and `activity`. 404 `group_not_found` for a bad id, an archived demo group or a group the
caller is not in. Plans hide cancelled ones. `stage` is the same value as the plans API
([PLANS.md](PLANS.md): `NO_MENU` → `ORDERING` → `ORDER_CONFIRMED` → `BILL_ADDED` →
`BILL_CONFIRMED`); `paidOff` is true once a confirmed bill has nothing outstanding (or the plan is
COMPLETED), and `progress` (0–5) is the bar. `activity` is derived, newest first, max 15:
`GROUP_CREATED`, `PLAN_CREATED`, `BILL_CONFIRMED` (amount = bill total), `PAYMENT` (actor paid
counterpart) and `REMINDER` (actor reminded counterpart).
