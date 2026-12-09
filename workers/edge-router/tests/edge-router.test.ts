import { describe, it, expect, vi } from "vitest";
import { createEdgeRouterApp } from "../src/app.js";

describe("edge-router Hono app", () => {
  it("routes /api/v1/urls* and /api/v1/health* to url-service, /api/v1/analytics* to analytics-service, and /:shortCode to redirect-service", async () => {
    const urlService = {
      fetch: vi.fn(async (req: Request) =>
        Response.json({ routedTo: "url-service", path: new URL(req.url).pathname })
      ),
    };
    const analyticsService = {
      fetch: vi.fn(async (req: Request) =>
        Response.json({ routedTo: "analytics-service", path: new URL(req.url).pathname })
      ),
    };
    const redirectService = {
      fetch: vi.fn(async (req: Request) =>
        Response.json({ routedTo: "redirect-service", path: new URL(req.url).pathname })
      ),
    };

    const app = createEdgeRouterApp({ urlService, analyticsService, redirectService });

    const uRes = await app.request("/api/v1/urls", { method: "POST" });
    expect(await uRes.json()).toEqual({ routedTo: "url-service", path: "/api/v1/urls" });

    const hRes = await app.request("/api/v1/health/ready");
    expect(await hRes.json()).toEqual({ routedTo: "url-service", path: "/api/v1/health/ready" });

    const aRes = await app.request("/api/v1/analytics/q0U");
    expect(await aRes.json()).toEqual({
      routedTo: "analytics-service",
      path: "/api/v1/analytics/q0U",
    });

    const rRes = await app.request("/q0U");
    expect(await rRes.json()).toEqual({ routedTo: "redirect-service", path: "/q0U" });

    // Unknown /api/* routes return 404 directly without hitting redirect-service
    const unknownApi = await app.request("/api/v1/unknown");
    expect(unknownApi.status).toBe(404);
    expect(redirectService.fetch).toHaveBeenCalledTimes(1);
  });

  it("aggregates upstream service health probes on /health/services", async () => {
    let redirectHealthy = true;
    const app = createEdgeRouterApp({
      urlService: { fetch: async () => Response.json({ ok: true }) },
      analyticsService: { fetch: async () => Response.json({ ok: true }) },
      redirectService: {
        fetch: async () =>
          redirectHealthy ? Response.json({ ok: true }) : new Response("down", { status: 503 }),
      },
    });

    const healthy = await app.request("/health/services");
    expect(healthy.status).toBe(200);
    expect(await healthy.json()).toMatchObject({
      success: true,
      data: {
        status: "ok",
        services: {
          "url-service": "ok",
          "analytics-service": "ok",
          "redirect-service": "ok",
        },
      },
    });

    redirectHealthy = false;
    const degraded = await app.request("/health/services");
    expect(degraded.status).toBe(503);
    expect(await degraded.json()).toMatchObject({
      success: false,
      data: {
        status: "degraded",
        services: {
          "redirect-service": "unavailable",
        },
      },
    });
  });
});
