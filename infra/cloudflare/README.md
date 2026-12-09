# Cloudflare Edge Routing & Deployment Guide (`$0/month` Free Tier)

## Architecture & Route Precedence

`workers/auth-service` sits at the front edge as the centralized authentication gateway (`Client -> auth-service -> edge-router -> domain services`). It handles `/api/v1/auth/*` directly, bypasses auth on public allowlisted routes (`GET /:shortCode`, `/health*`, `GET /api/v1/urls/:shortCode`, `/availability`), and verifies `HS256` JWTs + Redis revocations before forwarding protected `/api/*` requests to `workers/edge-router` with `x-actor-id` and `x-gateway-secret`. All downstream Workers disable `workers.dev` exposure (`"workers_dev": false`).

## Option A: Free Custom Domain Routing (`$0/month`)

1. Attach your custom domain route in Cloudflare Dashboard -> **Workers & Pages -> `url-shortener-auth-service` -> Settings -> Domains & Routes** (e.g. `sho.rt/*`).
2. Cloudflare's global anycast edge automatically distributes traffic across edge PoPs and dispatches internally over Service Bindings (`auth-service -> edge-router -> url-service / analytics-service / redirect-service`, keeping `id-generator` private).

## Option B: Optional Paid Cloudflare Load Balancer (`$5/month` Add-on)

If you later enable the paid Cloudflare Load Balancing add-on (e.g. for custom regional origin pools or external fallback origins):

- Configure an HTTP Monitor probing `GET /health/services` (expects `200 OK`).
- Point the primary pool to the `auth-service` custom hostname.

## Local Multi-Worker Execution

Run all workers together locally with `auth-service` as the primary HTTP entrypoint (`http://localhost:8787`) and shared D1 persistence:

```bash
npx wrangler dev --persist-to database/d1/.wrangler/state -c workers/auth-service/wrangler.jsonc -c workers/edge-router/wrangler.jsonc -c workers/id-generator/wrangler.jsonc -c workers/url-service/wrangler.jsonc -c workers/analytics-service/wrangler.jsonc -c workers/redirect-service/wrangler.jsonc
```
