# Group Management (GR-01–06)

Authenticated with `Authorization: Bearer <accessToken>` like the users endpoints.

| Method | Path                          | Body / response                                                                        |
| ------ | ----------------------------- | -------------------------------------------------------------------------------------- |
| POST   | /api/groups                   | name (1–100), description?, memberPhoneNumbers? (≤ 49); 201 with the group and members |
| GET    | /api/groups                   | `{ groups }`: the caller's active groups, most recent activity first (GR-02)           |
| GET    | /api/groups/:id               | one group for 02 Trang nhóm: members, balance, plans, recent activity (GR-02)          |
| POST   | /api/groups/:id/invitations   | 201 `{ code, url, groupName, expiresAt }`: a new invite link (GR-03)                   |
| GET    | /api/invitations/:code        | the group behind a code, who invited, `alreadyMember` (GR-03)                          |
| POST   | /api/invitations/:code/accept | join as MEMBER: `{ groupId, groupName, joined, alreadyMember }` (GR-03)                |

The creator is always the first member, with role `OWNER`; everyone else joins as `MEMBER`.
Phone numbers accept `0912345678` or `+84912345678` and are deduplicated; the creator's own
number is ignored. If any number has no account, nothing is created and the API returns
404 `member_not_found` listing the unknown numbers. Demo accounts count as unknown outside
demo mode. The list leaves out archived demo groups. Invite links are GR-03 (below).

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

## GR-03: invite link and joining

Any active member can create an invite (`Sao chép link mời` on 04 Thông tin nhóm). A code is 8
characters from an alphabet without look-alikes (no 0/O, 1/I/L), shown as `K7QM-2XPD`. Only its
SHA-256 goes into `group_invitations.token_hash`, so every call makes a new code; each one works
for 7 days (`expires_at`) unless revoked (the demo reset revokes them). The link is
`<PUBLIC_APP_URL or the request origin>/join/K7QM-2XPD`: a small web page that shows the code and
opens the app at `moomoo://join/K7QM2XPD`. It says nothing about the group, since links travel.

The `:code` path segment accepts any casing, spaces or dashes, or a whole link. Unknown or
malformed codes and codes of archived demo groups give 404 `invitation_not_found`; expired or
revoked ones 410 `invitation_expired`. Accepting adds the caller as `MEMBER`; someone who left comes
back as the same member row (role MEMBER, new `joined_at`); someone already in the group gets
`joined: false` and nothing changes. A new member's `last_read_at` is the join time, so older
chat does not show as unread. A group holds at most 50 members: 409 `group_full`.
`GET /api/groups/:id` lists later joins in `activity` as `MEMBER_JOINED`.
