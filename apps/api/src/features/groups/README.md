# Group Management (GR-01–06)

Authenticated with `Authorization: Bearer <accessToken>` like the users endpoints.

| Method | Path        | Body / response                                                                        |
| ------ | ----------- | -------------------------------------------------------------------------------------- |
| POST   | /api/groups | name (1–100), description?, memberPhoneNumbers? (≤ 49); 201 with the group and members |
| GET    | /api/groups | `{ groups }`: the caller's active groups, newest first, with role and memberCount      |

The creator is always the first member, with role `OWNER`; everyone else joins as `MEMBER`.
Phone numbers accept `0912345678` or `+84912345678` and are deduplicated; the creator's own
number is ignored. If any number has no account, nothing is created and the API returns
404 `member_not_found` listing the unknown numbers. Demo accounts count as unknown outside
demo mode. The list leaves out archived demo groups. Invite links are GR-03.

`/api/groups/people` feeds the member picker when creating a group. There is no friends table:
knowing someone means being in an active group together. Sorted by shared groups, capped at 50.
