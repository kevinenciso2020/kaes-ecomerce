# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Clothing e-commerce store (Colombia) — monorepo with two independent **pnpm** packages (each with its own `pnpm-lock.yaml` and `packageManager` pin; no workspace, no root `package.json`):

- `backend/` — Express 4 API + Prisma 5 (PostgreSQL/Neon), plain JavaScript ESM (`"type": "module"`), deployed to Railway (root directory `backend`, built with `backend/Dockerfile`; start command `pnpm run start:prod`). The root `Dockerfile` is an equivalent build from the repo root.
- `frontend/` — Astro 7 (`output: 'server'`, `@astrojs/cloudflare` adapter → Cloudflare Workers) with React islands and nanostores.

Code comments, log context, API error messages and UI copy are in **Spanish**; keep new ones in Spanish. `AGENTS.md` has deployment steps and `docs/LANZAMIENTO.md` is the pre-launch runbook.

## Commands

Run each from its package directory (`cd backend` / `cd frontend`).

```bash
# backend
pnpm run dev                  # nodemon src/server.js
pnpm test                     # Vitest unit + integration (Prisma mocked, no DB needed)
pnpm exec vitest run tests/unit/stock.service.test.js  # single file
pnpm exec vitest run -t "nombre del test"              # single test by name
TEST_DATABASE_URL=postgresql://... pnpm run test:db  # real-Postgres tests (tests/db/**); DB is wiped before each test
pnpm run db:migrate           # prisma migrate dev (create a migration after editing schema.prisma)
pnpm run db:seed              # colors/sizes/categories; admin only if SEED_ADMIN_EMAIL/PASSWORD are set
pnpm run cleanup:test-data    # dry run; add `--confirm` to apply
pnpm run lint && pnpm run format:check  # same in frontend; CI fails on either

# frontend
pnpm run dev                  # localhost:4321
pnpm test                     # Vitest + jsdom
pnpm run build                # needs PUBLIC_API_URL set
pnpm exec wrangler dev        # after build: run the Worker locally in workerd
```

Both packages have `pnpm run lint` (ESLint) and `pnpm run format:check` / `pnpm run format` (Prettier: no semicolons, single quotes, `printWidth` 120, trailing commas); CI **fails** on either, so run `pnpm run lint && pnpm run format:check` in each touched package before pushing. The frontend also runs `pnpm run check` (astro check), informational only. CI (`.github/workflows/ci.yml`) also runs: `prisma validate`, `pnpm test`, `pnpm run test:db` against Postgres 16, a **migration drift check** (`prisma migrate diff ... --exit-code` — every `schema.prisma` change needs a matching migration), frontend build + `wrangler deploy --dry-run` (Worker size check), and `pnpm audit --audit-level high --prod`. pnpm 10 only runs install scripts for packages listed in `pnpm.onlyBuiltDependencies` (Prisma in backend; esbuild/workerd in frontend) — add new ones there if a dependency needs its postinstall.

## Backend architecture

- `src/app.js` builds the Express app (importable by supertest); `src/server.js` does `validateEnv()`, `listen`, graceful shutdown and starts `jobs/maintenance.js` (every 10 min: expire stale unpaid orders, purge expired tokens; disable with `DISABLE_JOBS=true`). `src/instrument.js` initializes Sentry and must stay the first import in `server.js`.
- Layering per domain: `routes/*.routes.js` → `validators/*.validator.js` (express-validator, wrapped by `middleware/validate.js`, returns `400 { errors: [{field, message}] }`) → `controllers/*.controller.js` (thin, `try/catch → next(err)`) → `services/*.service.js` (all Prisma/business logic). Errors reach `middleware/error.middleware.js`, which also maps multer errors and reports to Sentry. All routes are under `/api/v1`; health check is `/api/health`.
- **Middleware order matters** in `app.js`: request context/pino logging → helmet → CORS → CSRF → global rate limit → cookie parser → raw body for the two payment webhook paths → JSON parser → routes. Webhook routes must receive a raw `Buffer` for signature verification.
- **Auth**: JWT access + refresh tokens in httpOnly cookies (a `Bearer` header also works). Refresh tokens are stored/rotated in DB. Cookie `sameSite` is `lax` when `COOKIE_DOMAIN` is set or in dev, `none` in cross-site production (e.g. `*.workers.dev` ↔ Railway). Because of `sameSite=none`, `csrf.middleware.js` requires an allowed `Origin`/`Referer` on every POST/PUT/PATCH/DELETE except payment webhooks (`WEBHOOK_PATHS`, also exempt from the global rate limit). Allowed origins = `FRONTEND_URL` + `ALLOWED_ORIGINS` (+ localhost outside production) — shared by CORS and CSRF.
- **Authorization**: roles `CUSTOMER`, `ADMIN`, `SUPER_ADMIN`. `isAuth`/`isAdmin` in `auth.middleware.js`; permission-based `authorize(PERMISSIONS.X)` / `authorizeRole` in `authorization.middleware.js` (user/admin management is SUPER_ADMIN-only). Some routes also require `requireVerifiedEmail`.
- **SSR trust**: the Astro server sends `x-ssr-key: SSR_API_KEY`; `isTrustedSsrRequest` exempts those requests from the per-IP rate limit (all SSR traffic shares few IPs).
- **Money flow**:
  - Prices, discounts, coupons and shipping are always computed server-side in `services/pricing.service.js#buildQuote` (used by both `POST /orders/quote` and order creation). Never trust client totals. `Product.price` is the final price **with IVA**, derived as `finalPrice(basePrice, taxRate)` (`services/tax.service.js`); admins enter `basePrice`, and the global rate lives in `tax_settings` (`services/tax-settings.service.js`).
  - Payments: Wompi (primary, Web Checkout + signed events), MercadoPago, Addi (BNPL; callback protected with Basic auth) and manual bank transfer (customer uploads a proof to Cloudinary as `authenticated`, an admin approves it via `POST /admin/orders/:id/transfer/review` → `services/bank-transfer.service.js`). All but Wompi are optional and hidden unless their env vars are set (`GET /payments/methods`); account setup is in `docs/PAGOS.md`. Every payment status change — webhook, redirect verification or admin transfer review — goes through `services/payment.service.js#processPaymentUpdate`, which is idempotent via `PaymentEvent.eventKey`, locks the order row, and deducts stock atomically.
  - Stock is only deducted when a payment is approved (`stock.service.js#tryDeductStockForItems`, variant-level or product-level) and restored on cancellation/refund. Order status changes are logged in `OrderStatusLog`.
- **Electronic invoicing (DIAN)**: `services/einvoice/` builds UBL 2.1 invoices/credit notes, CUFE/CUDE, XAdES-EPES signature and the SOAP/WS-Security client; `einvoice.service.js` orchestrates (triggered after payment approval / admin status changes, retried by the maintenance job). Off unless `EINVOICE_ENABLED=true`. Tests validate XML against the official DIAN XSDs in `tests/fixtures/dian-xsd`. See `docs/FACTURACION_ELECTRONICA.md`.
- `config/prisma.js` appends pool/timeout params to `DATABASE_URL`; use the exported singleton `prisma`, and pass a `tx`/`db` argument into services that must run inside `prisma.$transaction`.
- **Internal fields are omitted globally** (`INTERNAL_FIELDS` in `config/prisma.js`, Prisma `omitApi` preview): `Product.costPrice`, `OrderItem.unitCost` and the `Payment` fee fields (`providerFee`, `taxWithheld`, `netReceived`) never come back from a query unless it asks with `omit: { field: false }` or `select`. Only admin code (admin-orders/admin-products services, `profit.service.js`) should do that. `profit.service.js#computeOrderProfit` = total − gateway fee − shipping − item cost; MercadoPago fees come from `mpFees()` in `config/mercadopago.js`.
- Logging: pino via `req.log` (falls back to `config/logger.js`); log with an object + dotted event name, e.g. `req.log.warn({ reqId: req.id }, 'auth.token_missing')`.

## Backend tests

- `tests/setup.js` sets `NODE_ENV=test` and dummy secrets. In test mode, rate limiting **and CSRF** are disabled.
- Integration tests mock Prisma per file with `vi.mock('../../src/config/prisma.js', () => ({ prisma: { model: { method: vi.fn() } } }))`, mock uploads with `tests/mocks/upload.mock.js`, sign JWTs directly with `process.env.JWT_SECRET`, and hit `app` via supertest.
- `tests/db/**/*.db.test.js` run only under `vitest.db.config.js` (serial, real Postgres) and cover concurrency, webhook idempotency, coupons and state transitions — add tests there for anything involving locking or stock.

## Frontend architecture

- SSR on Cloudflare Workers (`wrangler.jsonc`, deployed by Workers Builds on push to `main`; `nodejs_compat` makes `process.env` work). File-based routes in `src/pages/` (Spanish paths: `/productos`, `/carrito`, `/checkout`, `/perfil`, `/admin/*`). Layouts: `BaseLayout.astro`, `ShopLayout.astro`. Interactive parts are React components hydrated with `client:*` directives; admin panel components live in `src/components/admin/`.
- `src/lib/api.js` is the single API client: `credentials: 'include'`, automatic token refresh on 401 with a subscriber queue, network retry, `ApiError`, and `x-ssr-key` added only when running on the server. Add new endpoints there rather than calling `fetch` directly.
- State in `src/stores/*.store.js` (nanostores): `auth.store` (current user), `cart.store` (localStorage for guests, synced to the API when logged in), `coupon.store`.
- `src/middleware.js` guards `/admin` by forwarding the `accessToken` cookie to `GET /auth/me` (the Worker never holds `JWT_SECRET`). The cookie is only visible when front and API share a domain; unless `ADMIN_SSR_GUARD=strict`, missing cookies fall through and the page checks the role client-side. Real authorization is always the backend; admin pages fetch their data from the browser.
- The middleware also redirects `www.` → apex, serves/stores public pages that send `s-maxage` in the edge cache (`src/lib/page-cache.js`, `caches.default`; header `x-kaes-cache: HIT|MISS`; no-op in dev/tests and on `*.workers.dev`) and sets security headers on every SSR response (`src/lib/security-headers.js`). Static files get the same headers from `public/_headers` — keep both in sync.
- Env: `PUBLIC_*` (`PUBLIC_API_URL`, required, e.g. `https://api.kaes-simplyeternal.co/api/v1`) and `SITE_URL` are **build-time**; `SSR_API_KEY` (secret, same value as backend) and `ADMIN_SSR_GUARD` are Worker **runtime** vars. Frontend requires Node >= 22.12.
