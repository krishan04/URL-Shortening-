# URL Shortener

## Overview

Monorepo with React + Vite frontend and Express + TypeScript backend, PostgreSQL + Prisma, Zod validation, ESLint/Prettier, Vitest tests.

## Architecture

- `frontend/` - React 19 + TypeScript + Vite
- `backend/` - Express 5 + TypeScript (ESM), feature-based structure
- `docker-compose.yml` - optional local PostgreSQL
- Prisma schema in `backend/prisma/`

## Prerequisites

- Node.js 20.x+
- npm 10.x+
- PostgreSQL 14+ running natively (default). Docker Compose is optional.

## Installation

```bash
npm install
```

## Environment Configuration

Copy example env files:

```bash
cp .env.example .env 2>/dev/null || true
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Edit values as needed. Never commit real `.env` files.

Backend vars: `NODE_ENV`, `PORT`, `FRONTEND_ORIGIN`, `DATABASE_URL`  
Frontend vars: `VITE_API_BASE_URL`

## Database Setup (Native PostgreSQL — Default)

Your system PostgreSQL is already running on `localhost:5432`. Create the role and database:

```sql
CREATE USER url_shortener WITH PASSWORD 'change_me';
CREATE DATABASE url_shortener OWNER url_shortener;
-- Prisma Migrate needs to create a shadow database during `prisma:migrate:dev`.
ALTER USER url_shortener CREATEDB;
```

Then set `DATABASE_URL` in `backend/.env` to match, e.g.:
`postgresql://url_shortener:change_me@localhost:5432/url_shortener`

URL-encode reserved characters in credentials.

## Optional Docker Compose Database Setup

If you do not have a native PostgreSQL, start one with Docker:

```bash
npm run db:up
```

Stop it with `npm run db:down`. The service binds to `127.0.0.1:5432` with a named
volume (`pg_data`) and healthcheck, and pins `postgres:16-alpine`.

Note: if a native PostgreSQL is already listening on 5432, `npm run db:up` will fail
with `bind: address already in use` — use the native instance instead.

## Prisma

Generate client:

```bash
npm run prisma:generate
```

Create/apply migration (dev):

```bash
npm run prisma:migrate:dev
```

Deploy migrations:

```bash
npm run prisma:migrate:deploy
```

## Development

Run both:

```bash
npm run dev
```

Or separately:

```bash
npm run dev:frontend
npm run dev:backend
```

## Health Endpoints

- `GET /api/v1/health` - process health (no DB required)
- `GET /api/v1/health/ready` - DB readiness via Prisma

## Testing & Quality

```bash
npm install
npm run test
npm run lint
npm run format:check
npm run typecheck
npm run build
```

Tests: Vitest + Supertest (backend) and Vitest + React Testing Library + jsdom (frontend).

- Backend: `backend/tests/` — health responses, error handling, env validation, DB readiness (conditional)
- Frontend: `frontend/src/__tests__/App.test.tsx` — loading/healthy/unavailable/retry behavior

## Scope

- `packages/shared/`: Runtime-agnostic Base62 encoding, Zod validation, Web Crypto HS256 JWT auth, D1 repository, and Upstash Redis REST cache client.
- `workers/`: Cloudflare Workers (`id-generator`, `url-service`, `redirect-service`, `analytics-service`, `edge-router`) and `database/d1/` SQLite migrations.
- `frontend/`: React 19 + Vite dashboard (health status, URL creator, lifecycle management, and analytics).
- `backend/`: Local Express 5 + PostgreSQL + Prisma baseline.

## Cloudflare Workers Local Development

1. Apply local D1 migrations:

```bash
npm run build -w @url-shortener/shared
npm run d1:migrate:local
```

2. Copy `.dev.vars.example` to `.dev.vars` inside `workers/auth-service/`, `workers/url-service/`, `workers/redirect-service/`, and `workers/analytics-service/` (ensuring `AUTH_SECRET` matches `scripts/mint-dev-token.mjs` and `INTERNAL_GATEWAY_SECRET` matches across `auth-service`, `url-service`, and `analytics-service`).

3. Run all Workers locally (`auth-service` acts as the front authentication gateway in front of `edge-router`; see `infra/cloudflare/README.md` for route precedence & deployment):

```bash
npm run dev:workers
```

Or invoke `wrangler dev` directly with `auth-service` first and the shared D1 persistence path:

```bash
npx wrangler dev --persist-to database/d1/.wrangler/state -c workers/auth-service/wrangler.jsonc -c workers/edge-router/wrangler.jsonc -c workers/id-generator/wrangler.jsonc -c workers/url-service/wrangler.jsonc -c workers/analytics-service/wrangler.jsonc -c workers/redirect-service/wrangler.jsonc
```

4. In a second terminal, start the frontend (`http://localhost:5173`, configured via `frontend/.env` to talk to `http://localhost:8787`):

```bash
npm run dev:frontend
```

## Troubleshooting

- Ensure DATABASE_URL is correct and DB reachable
- If `npm run db:up` fails with "address already in use", a native PostgreSQL is already running — use it directly instead of Docker
- If Prisma client not generated, run `npm run prisma:generate`
- Check CORS origin matches frontend URL
