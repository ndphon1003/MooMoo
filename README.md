# MooMoo

**Group food ordering and bill splitting with an AI assistant.** MooMoo is our entry for MoMo Techday 2027 (the "Chia Bill Nhóm" theme).

A group opens a plan, adds the shop's menu, and chats about what everyone wants. The AI reads the menu photo and the chat and drafts one combined order. After buying, the buyer snaps the receipt: the AI reads it, matches each line to the order and flags anything that does not match. The server then splits the real amount paid (discounts, vouchers and fees included), nets debts across the group, and members settle up through a MoMo wallet.

The app UI is in Vietnamese. Money is always an integer number of VND (`BIGINT` in Postgres, `bigint` in TypeScript, `Long` in Kotlin). The server is the only place that calculates who pays what; the app only displays results and sends user choices.

## Features

| Area                     | What it does                                                                                                                                                                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Accounts                 | Phone number + password sign-up and login (JWT). Profile with display name and letter avatar. Each account has a simulated MoMo wallet.                                                                                                                                  |
| Groups                   | Create a group and add members by phone number or from people you already share a group with. Group page with plans, activity, unread count and balances. Leave a group.                                                                                                 |
| Invites                  | 8-character invite codes (valid 7 days) shared as a link that opens the app through a `moomoo://join/CODE` deep link.                                                                                                                                                    |
| Chat                     | Group chat and per-plan chat with near-real-time delivery (Postgres `LISTEN/NOTIFY` long polling). The AI may read a plan's chat only after the group grants consent.                                                                                                    |
| AI menu reading          | Upload menu photos (or paste text) and the AI extracts dishes, sizes, toppings and prices. Every item can be edited, added or removed afterwards.                                                                                                                        |
| AI orders from chat      | The AI turns the plan chat into a draft order per member, using item and option IDs from the menu. Vague requests become questions for the buyer instead of guesses. The buyer reviews, edits and confirms, then gets a merchant view of the order to read to the shop.  |
| AI bill reading          | Photograph the receipt (or type it in). The AI reads merchant, bill number, lines, discounts, fees and total. A receipt can only be confirmed once per group.                                                                                                            |
| Bill matching            | The AI proposes which order line each receipt line belongs to; the server validates every match and reports discrepancies (missing items, extra items, price differences) for human review before confirmation. Confirmed bills can be revised as a new version.         |
| Discount / voucher split | Discounts split proportionally to each member's gross amount or equally, optionally only over selected receipt lines. Fees split proportionally. Rounding uses the **largest remainder** method in integer arithmetic, so shares always add up exactly to what was paid. |
| Per-person breakdown     | Each member sees how their share was calculated (items, discount, fees, total) and can share that text through the Android share sheet.                                                                                                                                  |
| Debts                    | Debts come only from confirmed bills, are netted per pair across all plans in the group, and can be filtered by plan or member with links back to the source bills. Home shows "to collect / to pay" totals and a to-do list.                                            |
| MoMo payment             | Payment requests, transfers to the receiver's MoMo wallet with an idempotency key, a success screen, and the receiver's "received" confirmation with undo. **Wallets and transfers are simulated (`provider: MOCK`); no real MoMo API is called.**                       |
| Demo mode                | With `DEMO_MODE=true` on an isolated demo database, the API seeds synthetic accounts and the app shows a one-tap account picker. Otherwise the app uses real phone + password login.                                                                                     |

## Architecture

```
Android app (Kotlin Multiplatform + Compose Multiplatform, mobile/)
        │  HTTPS / JSON, Bearer JWT
        ▼
API (Next.js route handlers, apps/api) ──► Postgres on Supabase (local: Docker), Prisma migrations
        ├──► Photo storage: STORAGE_DRIVER = local | s3 | cloudinary
        └──► AI: AI_PROVIDER = mock | openai | bedrock
```

- **API** (`apps/api`): Next.js 15 route handlers in `app/api`, feature logic in `src/features/<feature>` (`users`, `groups`, `menus`, `orders`, `bills`, `debts`, `home`). Inputs and AI outputs are validated with Zod.
- **Database**: PostgreSQL via Prisma (`apps/api/prisma`). Supabase hosts the shared database (ap-southeast-1); Docker runs one locally. Debt balances come from SQL views over confirmed bills and settlements.
- **Storage**: `local` writes to `apps/api/.uploads/`, `s3` uses `S3_BUCKET`, and `cloudinary` stores private raw assets using `CLOUDINARY_URL` under the `CLOUDINARY_FOLDER` prefix (default `moomoo`). Images are only served through authorized API routes.
- **AI**: `mock` returns fixed answers and costs nothing. `openai` uses the OpenAI Responses API with strict function calling (default `gpt-4.1-mini`; we use `gpt-4.1` for the demo via `OPENAI_MODEL`). `bedrock` uses Amazon Bedrock with `global.amazon.nova-2-lite-v1:0` by default (`BEDROCK_MODEL_ID`). The AI only proposes; the server checks every ID and does all money math.
- **Mobile** (`mobile/`): `shared` holds the API client, session storage (Android Keystore), repositories and money formatting, with tests; `composeApp` holds Compose screens and ViewModels. iOS targets compile but there is no Xcode project yet.
- **Infra** (`infra/`): AWS CDK, used only for tagged releases. Nothing on `main` deploys automatically.

## Repository layout

| Path                 | Contents                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------- |
| `apps/api/`          | API: routes in `app/api`, features in `src/features`, scripts and AI evaluation fixtures |
| `apps/api/prisma/`   | Database schema, migrations and demo seed ([README](apps/api/prisma/README.md))          |
| `mobile/`            | Kotlin Multiplatform app ([README](mobile/README.md))                                    |
| `infra/`             | AWS CDK for releases ([README](infra/README.md))                                         |
| `docs/screens/`      | The 23 UI design screens                                                                 |
| `docs/evidence/`     | Screenshots from end-to-end test runs                                                    |
| `.github/workflows/` | CI for pull requests, mobile build, release                                              |

## Running locally

Requirements: Node 22, Docker, pnpm (`corepack enable`), and for the app JDK 17 plus the Android SDK.

### API

```bash
pnpm local:setup              # install deps, copy .env.example to apps/api/.env.local, start Postgres
pnpm --filter api db:migrate  # apply migrations to local Postgres
pnpm dev                      # API on http://localhost:3000
```

Check http://localhost:3000/api/health. It reports the database status, the storage driver and the AI provider.

To run on another port, for example the one the APK points at:

```bash
cd apps/api
npx dotenv -e .env.local -- npx next dev -p 3040
```

| Command                             | Purpose                                        |
| ----------------------------------- | ---------------------------------------------- |
| `pnpm local:up` / `pnpm local:down` | Start / stop local Postgres (data is kept)     |
| `pnpm local:reset`                  | Wipe local data and start again                |
| `pnpm --filter api db:deploy`       | Apply migrations to a deployed database        |
| `pnpm --filter api db:seed:demo`    | Seed demo accounts (demo database only)        |
| `pnpm --filter api eval:orders`     | Measure AI order accuracy on fixture chats     |
| `pnpm check`                        | Lint, format check, typecheck and tests, as CI |

### Environment variables

Set these in `apps/api/.env.local` (git-ignored) or in the API process environment. `.env.example` documents each one. **Never commit values, and never put secrets into the Android app.**

| Group    | Variables                                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Database | `DATABASE_URL`, `DIRECT_URL`                                                                                                   |
| Auth     | `JWT_SECRET`                                                                                                                   |
| Storage  | `STORAGE_DRIVER`, `S3_BUCKET`, `CLOUDINARY_URL`, `CLOUDINARY_FOLDER`                                                           |
| AI       | `AI_PROVIDER`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `BEDROCK_MODEL_ID`, `APP_REGION`, `AI_ORDER_TIMEOUT_MS`, `AI_ORDER_TEST_MODE` |
| Demo     | `DEMO_MODE`, `DEMO_PASSWORD`, `DEMO_DATABASE_NAME`, `DEMO_RESET_ENABLED`, `DEMO_RESET_TOKEN`                                   |
| Links    | `PUBLIC_APP_URL` (base URL for invite links)                                                                                   |

Bedrock uses the standard AWS credential chain (for example `aws configure`, SSO, or a Bedrock API key in `AWS_BEARER_TOKEN_BEDROCK`). Bedrock API keys expire, so renew one before a demo.

### Android APK

```bash
cd mobile
./gradlew :shared:testDebugUnitTest
MOOMOO_API_URL=http://10.0.2.2:3040 ./gradlew :composeApp:assembleDebug --no-daemon
```

The APK is written to `mobile/composeApp/build/outputs/apk/debug/`. `MOOMOO_API_URL` is baked in at build time:

- Emulator: `http://10.0.2.2:<port>` reaches the laptop.
- Real phone on the same Wi-Fi: `http://<laptop LAN IP>:<port>`. The LAN IP changes between networks, so rebuild the APK after switching networks.
- Release builds block plain `http`, so a phone APK pointing at a laptop must be a debug build (or use an `https` URL).

For demo mode, the demo password can be baked in with `MOOMOO_DEMO_PASSWORD` or `moomoo.demoPassword` in `mobile/local.properties` (git-ignored). Gradle needs JDK 17 and `sdk.dir` in `mobile/local.properties`.

## Demo notes

- The 03/12 demo runs the API on the laptop with Supabase, Cloudinary storage and `AI_PROVIDER=openai` with `OPENAI_MODEL=gpt-4.1` (or Bedrock Nova with a fresh API key).
- New accounts start with a 0 ₫ simulated wallet and there is no top-up screen, so demo wallets are funded directly in the database.
- A receipt can be confirmed only once per group, so each demo run needs a new group.
- The first AI order in a group asks for consent to read the chat.
- Review "Xem menu" after AI menu reading: models can misread a few prices, and the bill step flags any price difference.
- AI accuracy so far: the AI order evaluation (OR-02) passes 20/20 cases on `gpt-4.1`. Menu and bill reading were measured on one real Highlands menu and bill, and need more photos before the accuracy targets can be confirmed.

## CI and releases

Every pull request runs lint, format, typecheck, tests, the API build, a migration-vs-schema check and `cdk synth`; changes under `mobile/` also run Kotlin tests, Android lint and a debug APK build. Publishing a GitHub Release (for example `v1.0.0`) is the only path that deploys the API to AWS and attaches a release APK. See [infra/README.md](infra/README.md).

## Team

| Member | Areas                                                                    |
| ------ | ------------------------------------------------------------------------ |
| Vũ     | Groups, chat and plans, bill splitting and vouchers, debts, MoMo payment |
| Phôn   | Users, menus, AI orders, AI bills, dashboard                             |
| Thảo   | Testing (end-to-end on real phones) and the demo video                   |

Branch, PR and cost rules are in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

BSD 3-Clause, see [LICENSE](LICENSE).
