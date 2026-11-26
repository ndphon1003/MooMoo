# User Management integration tests

The suite is skipped by ordinary `pnpm test` unless `RUN_USER_DB_TESTS=true`.
The CI job creates a separate fresh `moomoo_demo_ci` PostgreSQL database, applies all
migrations and then runs the suite with real Prisma queries and actual route handlers.
Never point the suite at a shared or production database. It refuses a wrong database
name, disabled demo mode or pre-existing users/groups before making writes.

To run locally, create a fresh dedicated PostgreSQL database named e.g.
`moomoo_demo_local_test`. Point both connection strings at it, set `DEMO_MODE=true`,
`DEMO_DATABASE_NAME=moomoo_demo_local_test`, and `RUN_USER_DB_TESTS=true` in the process
environment, then from the repo root run:

```sh
pnpm install --frozen-lockfile
pnpm --filter api exec prisma migrate deploy
pnpm --filter api exec prisma generate
pnpm exec vitest run apps/api/prisma/tests/users.integration.test.ts
```

The tests generate ephemeral credentials in memory and do not require real secrets.
They leave test data in the disposable database to verify retained financial history.
Discard that database only after testing; never reset the team's Supabase DB.
