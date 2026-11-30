# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

REST API for CRX, a marketplace for independent French fashion brands. Fastify 5 + TypeScript (CommonJS) + Prisma 5 + PostgreSQL. It serves two clients: the web site (`../crx-frontend`, Next.js) and the creator mobile app (`../professionals-mobile-app`, Flutter). The mobile app's required endpoints are specified in `../professionals-mobile-app/crx-backend/apis.md` (that folder is a stale copy of this backend, not the real one).

## Commands

```bash
docker compose --env-file .env -f db/docker-compose.yml up -d   # local Postgres on localhost:5433
npx prisma migrate deploy                     # apply migrations
npx tsx --env-file=.env prisma/seed.ts        # seed (the script does not load .env itself)
npm run dev                                   # tsx watch, http://localhost:3001
npm run build && npm start                    # tsc -> dist/
npx tsc --noEmit                              # type-check (no linter configured)
npm test                                      # vitest, all tests
npx vitest run tests/uploads.test.ts          # one file
npx vitest run -t "uploads a photo"           # one test by name
```

`--env-file .env` on the compose command matters: without it Compose reads `db/.env` and the DB credentials won't match `DATABASE_URL`.

Schema changes: edit `prisma/schema.prisma`, then `npx prisma migrate dev --name <name>` (needs the DB up). Migrations must stay safe for production data — the Docker image runs `prisma migrate deploy` on every start (Render).

## Environment

`.env` (gitignored): `DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `REFRESH_TOKEN_EXPIRES_IN`, `RESEND_API_KEY`, `CLOUDINARY_URL`, plus `POSTGRES_USER/PASSWORD/DB` for the local DB container.

`import 'dotenv/config'` must stay the first import in `src/app.ts`: several modules (`lib/prisma`, `middlewares/authenticate`, `auth.service`) read `process.env` at load time.

## Architecture

- `src/app.ts` exports `buildApp()` and registers each module's routes under the `/api` prefix. **Importing `app.ts` also starts the HTTP server (port 3001) and the credits cron unless `NODE_ENV === 'test'`** — scripts that need app logic outside tests should import services directly.
- `src/modules/<name>/` — three layers per module:
  - `*.routes.ts`: paths, Fastify JSON-schema body validation (the `*.schemas.ts` Zod files are only used for TS types), and `preHandler: [authenticate, authorize('BRAND')]` guards.
  - `*.controller.ts`: calls the service and maps errors to HTTP. Services throw `new Error('SOME_CODE')` (e.g. `BRAND_NOT_FOUND`, `PRODUCT_NOT_FOUND`) and controllers switch on `err.message`.
  - `*.service.ts`: business logic + Prisma; multi-step writes use `prisma.$transaction`.
- **Response envelope** everywhere: `{ success: true, data }` or `{ success: false, message }`. User-facing messages are in French. Creates return 201.
- **Auth**: JWT access token with payload `{ userId, role }` set on `req.user`; refresh tokens are stored in `RefreshToken` and revoked on logout. Roles: `CONSUMER`, `BRAND`, `ADMIN`. A `BRAND` user has one `Brand` (created in the register transaction); brand-scoped services resolve it with `prisma.brand.findUnique({ where: { userId } })`.
- **`Product` is shared by both clients.** The web site reads `price` (Float, euros), `stock`, `sizes`, `images`. The mobile app's "article" fields (`category`, `audience`, `materials`, `stockBySize`, `madeBy`, …) are nullable additions — keep the legacy fields populated/derived so the web site keeps working.
- **Photos**: `POST /api/uploads/photos` (multipart, registered only inside the uploads plugin) stores the file via `src/lib/storage.ts` and creates a `Photo` row with no `productId`; it is attached to a product later. `getStorage()` returns Cloudinary (`CLOUDINARY_URL`) normally and an in-memory fake when `NODE_ENV === 'test'`.
- **Credits**: brands spend credits on `ServiceRequest`s; admin rejection refunds atomically; `src/jobs/creditsCron.ts` grants monthly credits on the 1st.
- Emails go through Resend (`src/lib/resend.ts`, templates in `src/emails/`).

## Tests

Vitest with `app.inject()` against the **real database from `.env`** (no mocks, no isolated test DB). Tests rely on seed data (brand user `createur@crx.fr` / `password123`, active products), so run the seed first, and clean up rows a test creates.
