# User Management (US-01–03)

All endpoints return JSON using the shared `route()` error format. Use
`Authorization: Bearer <accessToken>` for authenticated endpoints. Access JWTs expire
after one hour; login again to renew. They contain a user UUID, never a group member ID.

| Method | Path                    | Body / response                                                                  |
| ------ | ----------------------- | -------------------------------------------------------------------------------- |
| POST   | /api/auth/register      | displayName, phoneNumber, password (12–128 characters); returns user and token   |
| POST   | /api/auth/login         | phoneNumber, password; returns user and token                                    |
| GET    | /api/auth/demo-accounts | Seeded account choices, enabled only in demo mode                                |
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

On an isolated demo database, set `DEMO_MODE=true` and a private `DEMO_PASSWORD`
(12–128 characters) in `.env.local`, then run `pnpm db:seed:demo` from apps/api.
The script creates four synthetic accounts, each with 500,000 VND on first creation,
and a group, plan, menu, chat message, draft order and draft bill. It can be rerun
without resetting balances; it rotates only the seeded accounts' password. The
client lists demo accounts, then uses the ordinary password login endpoint.
The seed does not run on server startup. Do not seed a shared production database.

A destructive demo-reset API and S3 avatar upload are deliberately not included:
resetting financial records requires a separately agreed isolation and retention policy.
Initial avatars are supported now. Use `requireUserId(req)` and
`requireGroupMember(userId, groupId)` in future group-scoped routes.

## Credential response policy

Prisma globally omits `User.passwordHash` by default. Login alone explicitly selects
it for password verification. Every public user/wallet DTO uses an explicit field
allowlist, and the shared JSON route wrapper fails closed if a password or password
hash field appears at any depth. Neither password nor password hash is a JWT claim.
Never put credentials in free-form response messages or logs.

Server and seed failure logs use static messages rather than raw exceptions,
request bodies, database arguments or credentials. Do not enable Prisma query
logging or verbose debug tracing in deployed environments.
