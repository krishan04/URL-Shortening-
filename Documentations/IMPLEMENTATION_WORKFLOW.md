# URL Shortener — Implementation Workflow

> **Legend**
>
> - `[x]` Done and verified in the current codebase
> - `[ ]` Not done, incomplete, failing typecheck/lint, or pending Cloudflare migration
> - **Sequence is preserved strictly in dependency order**, even when a later sub-task was completed early or an earlier sub-task remains incomplete.

---

## Workflow Overview

```mermaid
flowchart LR
    T1["1. Monorepo & Tooling"] --> T2["2. Shared Core Domain"]
    T2 --> T3["3. Persistence (PG -> D1)"]
    T3 --> T4["4. ID Generator Worker"]
    T3 --> T5["5. Auth & Ownership"]
    T4 & T5 --> T6["6. URL Service Worker"]
    T6 --> T7["7. Redis Read Cache"]
    T6 & T7 --> T8["8. Redirect Service Worker"]
    T8 --> T9["9. Analytics Service Worker"]
    T6 & T8 & T9 --> T10["10. Edge Routing / Load Balancer"]
    T6 & T9 & T10 --> T11["11. Frontend UI"]
    T11 --> T12["12. E2E Verification & Deploy"]
```

---

## Phase 1: Foundation & Shared Domain

### Task 1: Monorepo & Dev Tooling

- [x] 1.1 Initialize npm workspaces (`frontend`, `backend`) and root scripts (`package.json`)
- [x] 1.2 Configure ESLint (`eslint.config.mjs`), Prettier (`.prettierrc`), and TypeScript configs
- [x] 1.3 Create environment example templates (`.env.example`, `backend/.env.example`, `frontend/.env.example`)
- [x] 1.4 Implement environment validation (`backend/src/config/env.ts`) + unit tests (`backend/tests/env.test.ts` — 7/7 pass)
- [x] 1.5 Add Cloudflare workspace packages (`packages/shared`, `workers/*`) and `wrangler` CLI tooling to root `package.json`
- [x] 1.6 Fix existing lint errors (16 ESLint errors in `app.ts`, `urls.controller.ts`, `urls.types.ts`, `urls.test.ts`) so `npm run lint` passes cleanly

### Task 2: Shared Core Domain (`packages/shared` / Current `backend/src/lib` & `shared`)

- [x] 2.1 Implement `BigInt`-safe Base62 utilities (`encodeBase62`, `decodeBase62`, `isBase62` in `backend/src/lib/base62.ts`) + unit tests (`backend/src/lib/base62.test.ts` — 17/17 pass)
- [x] 2.2 Implement domain errors (`AppError`, `NotFoundError`, `ValidationError`, `ServiceUnavailableError` in `backend/src/shared/errors/app-error.ts`) + error middleware (`backend/src/shared/middleware/error-handler.ts` — 5/5 pass)
- [x] 2.3 Implement Zod validation schemas & clock-injectable expiration policy (`backend/src/features/short-urls/urls.validation.ts`)
- [x] 2.4 Extract `base62`, `validation`, `errors`, and DTO contracts into runtime-agnostic `@url-shortener/shared` (`packages/shared/`) for all 4 Workers
- [x] 2.5 Clean up duplicate interfaces and `any` types in `backend/src/features/short-urls/urls.types.ts`

---

## Phase 2: Database, ID Generation & Security

### Task 3: Persistence & Schema (PostgreSQL Baseline -> Cloudflare D1)

- [x] 3.1 Set up local PostgreSQL Docker Compose (`docker-compose.yml`) and Prisma client (`backend/src/database/prisma-client.ts`)
- [x] 3.2 Define `ShortUrl` (`ACTIVE | DISABLED`, `expiresAt`, `deletedAt`) and `ClickEvent` models with Prisma migrations (`backend/prisma/schema.prisma`)
- [x] 3.3 Implement PostgreSQL repository (`create`, `findByShortCode`, `findByShortCodeForManagement`, `disable`, `enable`, `softDelete`, `updateExpiration`, `recordClick` in `backend/src/features/short-urls/short-url.repository.ts`)
- [x] 3.4 Create Cloudflare D1 SQLite migrations (`database/d1/migrations/0001_init.sql`) for `short_urls` (`owner_id`, partial lookup index where `deleted_at IS NULL`) and `click_events` (`ON DELETE RESTRICT`, `(short_url_id, clicked_at DESC)`)
- [ ] 3.5 Configure D1 binding (`DB`) in Wrangler and apply local + remote migrations (`wrangler d1 migrations apply`) _(local D1 config & `0001_init.sql` applied; `--remote` D1 provisioning pending Task 12.4)_
- [x] 3.6 Implement Worker-compatible D1 repository module (`packages/shared/src/d1-repository.ts` using parameterized D1 prepared statements)

### Task 4: ID Generator Service (`workers/id-generator`)

- [x] 4.1 Scaffold `workers/id-generator` Worker with `wrangler.jsonc` and `GET /health`
- [x] 4.2 Implement SQLite-backed `IdAllocator` Durable Object with persistent counter block pre-allocation (`ctx.storage`) for monotonic, collision-free IDs _(SQLite-backed DOs are supported on Workers Free plan)_
- [x] 4.3 Encode allocated IDs with `encodeBase62` from `@url-shortener/shared` (`{ id, shortCode }`)
- [x] 4.4 Expose private internal Service Binding RPC (`allocateId()`, `allocateBatch()`) for `url-service`
- [x] 4.5 Write Worker tests verifying uniqueness, Base62 round-trip, concurrency safety, and state persistence across Durable Object restarts (`workers/id-generator/tests/allocator-core.test.ts`)

### Task 5: Auth & Ownership Enforcement

- [x] 5.1 Add auth middleware placeholder (`requireAuth` in `backend/src/shared/middleware/auth.ts` checking non-empty `Authorization` header)
- [x] 5.2 Implement real Web Crypto HS256 JWT verification & signing helper (`packages/shared/src/auth.ts` — 4/4 tests pass)
- [x] 5.3 Wire `ownerId` extraction and `assertOwner` enforcement (`401`/`403`) into URL lifecycle and analytics Worker endpoints

---

## Phase 3: Core Services & Caching

### Task 6: URL Service (`workers/url-service` & Current `short-urls`)

- [x] 6.1 Implement health & readiness endpoints (`GET /api/v1/health`, `GET /api/v1/health/ready` in `backend/src/features/health/health.service.ts` & `health.routes.ts`)
- [x] 6.2 Implement `createUrl` and `getMetadata` in Express service (`backend/src/features/short-urls/urls.service.ts`)
- [x] 6.3 Complete missing Express lifecycle methods (`disableUrl`, `enableUrl`, `softDeleteUrl`, `updateExpiration`) in `backend/src/features/short-urls/urls.service.ts` _(fixes `TS2739`)_
- [x] 6.4 Wire Express URL controller and routes (`POST /api/v1/urls`, `GET /api/v1/urls/:shortCode`, `PATCH .../disable`, `PATCH .../enable`, `DELETE /:shortCode`, `PATCH .../expiration` in `urls.controller.ts` & `urls.routes.ts`)
- [x] 6.5 Write Express URL & lifecycle test suite (`backend/tests/urls.test.ts` — integration suite requires reachable Postgres; service unit tests pass in `backend/tests/urls.service.test.ts`)
- [x] 6.6 Scaffold `workers/url-service` Worker (Hono + `ID_GENERATOR` Service Binding + `DB` D1 binding + Redis client + `/api/v1/health` & `/ready`)
- [x] 6.7 Implement `POST /api/v1/urls` in `url-service` Worker: validate -> allocate ID from `ID_GENERATOR` -> insert into D1 -> warm Redis cache
- [x] 6.8 Implement `GET /api/v1/urls/:shortCode` and lifecycle mutations (`disable`, `enable`, `softDelete`, `updateExpiration`) in `url-service` Worker with auth/ownership + immediate Redis invalidation
- [x] 6.9 Write Worker tests (`workers/url-service/tests/url-service.test.ts`) for creation, validation, lifecycle rules, ownership `401`/`403`, and cache invalidation

### Task 7: Redis Quick-Read Cache Layer (Upstash Redis REST)

- [ ] 7.1 Provision Upstash Redis (HTTP/REST free tier) and configure Worker bindings/secrets (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) + local dev Redis/mock _(code & `.dev.vars.example` ready; live Upstash provisioning pending user credentials)_
- [x] 7.2 Implement shared Redis cache client (`packages/shared/src/redis-cache.ts`: `getCachedUrl`, `setCachedUrl`, `setNegativeCache`, `invalidateCachedUrl`, `ping`) storing `{ id, originalUrl, status, expiresAt, deletedAt }`
- [x] 7.3 Implement TTL & negative-cache policy (`computeCacheTtlSeconds` from `expiresAt`, 45s `NOT_FOUND` sentinel, and graceful `MISS` fallback on network/HTTP errors)
- [x] 7.4 Wire cache invalidation/re-warming on all `url-service` mutations (`create`, `disable`, `enable`, `softDelete`, `updateExpiration`)
- [x] 7.5 Write unit/integration tests (`packages/shared/src/redis-cache.test.ts`) for cache hit, miss, negative caching, TTL expiry, error fallback, and invalidation

### Task 8: Redirect Service (`workers/redirect-service` & Current `redirect`)

- [x] 8.1 Implement `resolveForRedirect` in `backend/src/features/short-urls/urls.service.ts`
- [x] 8.2 Implement Express redirect controller & router (`GET /:shortCode`, `302 Found`, `Cache-Control: no-store`, malformed code -> `404` in `redirect.controller.ts` & `redirect.routes.ts`)
- [x] 8.3 Write Express redirect test suite (`backend/tests/redirect.test.ts` — integration suite requires reachable Postgres)
- [x] 8.4 Scaffold `workers/redirect-service` Worker (`DB` D1 fallback + Redis client + `ANALYTICS_SERVICE` binding + `GET /health`)
- [x] 8.5 Implement hot read path `GET /:shortCode` in `redirect-service` Worker:
  - Validate Base62 format (reject invalid codes with `404` before touching Redis/D1)
  - Read from Redis (`url:{shortCode}`); on miss, query D1 and populate Redis via `ctx.waitUntil()`
  - Enforce `deletedAt === null`, `status === "ACTIVE"`, and `expiresAt === null || expiresAt > now`
  - Return `302 Found` with `Location` and `Cache-Control: no-store`
  - Emit click event asynchronously via `ctx.waitUntil()` (never blocking `302`)
- [x] 8.6 Write Worker tests (`workers/redirect-service/tests/redirect-service.test.ts`) for cache hit, D1 miss fallback, Redis outage fallback, lifecycle/expiry `404` rules, and non-blocking click emission

### Task 9: Analytics Service (`workers/analytics-service` & Current `click-tracker.ts`)

- [x] 9.1 Implement bounded in-process click queue prototype (`backend/src/features/short-urls/click-tracker.ts` — Node-only, unsuitable for stateless Workers)
- [x] 9.2 Scaffold `workers/analytics-service` Worker (`DB` D1 binding + `recordClick`/`recordClickBatch` RPC + Queue `queue()` handler + `POST /internal/clicks` + `GET /health`)
- [x] 9.3 Implement async click consumer batch-inserting `click_events` (`short_url_id`, `short_code`, `clicked_at`, `country`, `referer`, `user_agent`) into D1 via `DB.batch()`
- [x] 9.4 Implement `GET /api/v1/analytics/:shortCode` (auth/owner-checked): total clicks, daily click counts, top referrers, and top countries (retaining stats for disabled/expired/soft-deleted URLs)
- [x] 9.5 Write Worker tests (`workers/analytics-service/tests/analytics-service.test.ts`) for batch ingestion, malformed payload resilience, ownership `401`/`403`, and aggregation accuracy

---

## Phase 4: Routing, Frontend & Deployment

### Task 10: Edge Routing (Free Cloudflare Worker Routes / Router Worker)

- [x] 10.1 Define path routing precedence so API routes never collide with `/:shortCode`:
  - `/api/v1/urls*` -> `url-service`
  - `/api/v1/analytics*` -> `analytics-service`
  - `/*` (non-API paths) -> `redirect-service`
  - `id-generator` kept private behind Service Binding
- [x] 10.2 Configure health probes (`GET /api/v1/health`, `/health`, and `/health/services`) across Workers
- [x] 10.3 Configure free Cloudflare Worker Routes / `workers/edge-router` (`$0/month`, using Service Bindings) and document config in `infra/cloudflare/README.md`
- [x] 10.4 Verify route precedence and upstream health failover behavior (`workers/edge-router/tests/edge-router.test.ts`)

### Task 11: Frontend UI (`frontend/`)

- [x] 11.1 Scaffold React 19 + Vite + TypeScript app and typed health check API client (`frontend/src/App.tsx`, `frontend/src/lib/api.ts`)
- [x] 11.2 Add frontend health-check unit tests (`frontend/src/__tests__/App.test.tsx` — 4/4 pass)
- [x] 11.3 Extend `frontend/src/lib/api.ts` with typed methods for `createUrl`, `getMetadata`, `disableUrl`, `enableUrl`, `updateExpiration`, `softDeleteUrl`, and `getAnalytics`
- [x] 11.4 Build Short URL Creator form (`longUrl`, optional `expiresAt`, generated `shortUrl` + copy button)
- [x] 11.5 Build URL Lifecycle Manager panel (lookup, enable/disable, edit/clear expiration, soft delete)
- [x] 11.6 Build Analytics panel (total clicks, daily trend, top referrers & countries)
- [x] 11.7 Add frontend tests covering creation, lifecycle controls, error states, and analytics rendering (`frontend/src/__tests__/App.test.tsx`)

### Task 12: End-to-End Verification & Production Deployment

- [x] 12.1 Run full automated tests across `shared`, `workers/*`, and `frontend` (and `backend` non-DB unit tests)
- [x] 12.2 Pass workspace quality gates (`npm run typecheck`, `npm run lint`, `npm run build`, and `prettier --check` on active project files)
- [x] 12.3 Run local multi-worker end-to-end smoke test (`wrangler dev` + local D1 + noop cache fallback)
- [ ] 12.4 Deploy D1 migrations (`--remote`), all 5 Workers (`wrangler deploy`), routing, and frontend (Cloudflare Pages)
- [ ] 12.5 Run production smoke tests and finalize `walkthrough.md`
