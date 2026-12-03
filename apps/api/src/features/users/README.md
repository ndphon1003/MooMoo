# User Management (US-01–03)

All endpoints return JSON using the shared `route()` error format. Use
`Authorization: Bearer <accessToken>` for authenticated endpoints. Access JWTs expire
after one hour; login again to renew. They contain a user UUID, never a group member ID.

| Method | Path                    | Body / response                                                                  |
| ------ | ----------------------- | -------------------------------------------------------------------------------- |
| POST   | /api/auth/register      | displayName, phoneNumber, password (12–128 characters); returns user and token   |
| POST   | /api/auth/login         | phoneNumber, password; returns user and token                                    |
| GET    | /api/auth/demo-accounts | Seeded account choices, enabled only in demo mode                                |
| POST   | /api/auth/demo-reset    | Admin-only reset; separate header, no JSON body                                  |
| GET    | /api/users/me           | Own profile                                                                      |
| PATCH  | /api/users/me           | displayName, avatarKey (initial:A or null), bio, email, dateOfBirth (YYYY-MM-DD) |
| GET    | /api/users/me/wallet    | Own simulated wallet, balance as a decimal string in VND                         |

The auth response contains `user`, `accessToken`, `tokenType` and `expiresIn` (seconds).
Passwords use salted scrypt. Configure a random server-only `JWT_SECRET` of at least
32 bytes in `apps/api/.env.local`; for example generate one locally with
`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
Never commit credentials. Public registration does not verify phone ownership; this
is a prototype, not real MoMo identity verification. Add edge rate limiting before
public exposure. Logout on the client discards the access token; no refresh/revocation
store is introduced in this PR.

Migration 009 provisions wallets automatically. Registration must not create an
additional wallet. The wallet endpoint is read-only. Transfers belong to PM-02/04.

## Demo data

On an isolated demo database, configure the explicit environment below and run
`pnpm db:seed:demo` from `apps/api`. Use a private `DEMO_PASSWORD` (12–128 characters).
The script creates four synthetic accounts, each with 500,000 VND on first creation,
and a group, plan, menu, chat message, draft order and draft bill. It can be rerun
without resetting balances; it rotates only the seeded accounts' password. The
client lists demo accounts, then uses the ordinary password login endpoint.
The seed does not run on server startup. Do not seed a shared production database.

Initial avatars are supported; S3 upload is outside this scope. Use `requireUserId(req)` and
`requireGroupMember(userId, groupId)` in group-scoped routes.

## Dedicated demo database and admin reset

Use a disposable PostgreSQL database named `moomoo_demo` or `moomoo_demo_<suffix>`.
Both `DATABASE_URL` and `DIRECT_URL` must point at that same database. The seed and
reset services independently check `current_database()` before writes. Do not use
Supabase's shared `postgres` database, the team database, or a public production DB.
Set `DEMO_MODE=true`, `DEMO_DATABASE_NAME=<actual name>`, `DEMO_PASSWORD` and
`JWT_SECRET` in `apps/api/.env.local`. Apply all migrations (`pnpm db:deploy`
with the demo environment loaded), generate Prisma Client, then run `pnpm db:seed:demo`.

To enable the reset endpoint, set `DEMO_RESET_ENABLED=true` and an independent random
`DEMO_RESET_TOKEN` (32 random bytes encoded as 64 hex characters, distinct from the
demo password and JWT secret). Use the same local randomBytes command above, but
generate a separate value. Use
`POST /api/auth/demo-reset` with the `X-Demo-Reset-Token` header and no request body.
A normal user JWT is insufficient. The endpoint returns `{ groupId, planId, archivedGroupId }`;
clients must reload the group/plan and membership IDs. Reset is disabled by default.
Do not embed the admin credential in the APK, browser bundle or client storage.
Only an operator on a dedicated demo environment should invoke reset.

Reset archives the current fixture generation, revokes its invitations, cancels its
pending requests and active plans, marks memberships LEFT, restores the synthetic
profiles and balances to their initial values, and creates a fresh Sasin fixture.
No financial row is hard-deleted: old bills/orders/splits/transactions/settlements
remain in their original group. In-flight payments or mixed demo/non-demo membership
cause reset to fail without changes. Legacy fixed-ID fixtures are adopted only after
checking their graph. Seed remains idempotent for the active generation; reset is
repeatable (one active generation, new IDs each time). Administrative simulated
funding is not a real transfer or a settlement. Future group/dashboard/debt readers
must exclude archived demo groups; payment writers must re-check active membership
inside their transaction. Do not reuse demo accounts in unrelated groups.

## Wallet and membership contracts

`GET /api/users/me/wallet` preserves `mode: "SIMULATED"` and adds the compatible
`walletMode: "simulated"` alias required by US-03. Balance stays a decimal VND string.
`resolveRecipientWallet(actorUserId, groupId, recipientMemberId, tx?)` resolves
GroupMember → User → Wallet on the server. It rejects nonmembers, wrong group,
inactive membership or wallet, and unavailable or inconsistent wallet mappings.
The result contains member/user/wallet IDs, display name, avatar and the authoritative
wallet phone number (no balance). Never trust a recipient phone supplied by a client.
Call the helper inside the payment transaction and separately authorize payer/receiver
and amount. Payments is not implemented in this branch, so request/transfer integration
is pending PM-01/02/04. `getMemberProfile(actorUserId, groupId, memberId, tx?)` returns
current name/avatar through the user relation, including departed target members for
historical chat/order/bill rendering; the requesting actor must be active.

## Credential response policy

Prisma globally omits `User.passwordHash` by default. Login alone explicitly selects
it for password verification. Every public user/wallet DTO uses an explicit field
allowlist, and the shared JSON route wrapper fails closed if a password or password
hash field appears at any depth. Neither password nor password hash is a JWT claim.
Never put credentials in free-form response messages or logs.

Server and seed failure logs emit only allowlisted diagnostic events, categories,
known Prisma error codes and fixed reasons. No raw exception, stack, cause, request
body, query arguments, password, hash or token is logged. Do not enable Prisma query
logging or verbose debug tracing. Configure proxies and monitoring to redact
Authorization and X-Demo-Reset-Token. Reset credentials are intentionally not
enabled on the public Render service (`DEMO_RESET_ENABLED=false`).

See [integration test instructions](../../../prisma/tests/USER-MANAGEMENT.md).
