import { Hono } from "hono";

export interface FetcherBinding {
  fetch(request: Request): Promise<Response>;
}

export interface EdgeRouterDeps {
  urlService: FetcherBinding;
  analyticsService: FetcherBinding;
  redirectService: FetcherBinding;
  now?: () => number;
}

async function probeService(service: FetcherBinding, path: string): Promise<boolean> {
  try {
    const res = await service.fetch(new Request(`https://internal${path}`, { method: "GET" }));
    return res.ok;
  } catch {
    return false;
  }
}

export function createEdgeRouterApp(deps: EdgeRouterDeps): Hono {
  const now = deps.now ?? Date.now;
  const app = new Hono();

  app.get("/health", (c) => {
    return c.json({
      success: true,
      data: {
        status: "ok",
        service: "edge-router",
        timestamp: new Date(now()).toISOString(),
      },
    });
  });

  app.get("/health/services", async (c) => {
    const [urlOk, analyticsOk, redirectOk] = await Promise.all([
      probeService(deps.urlService, "/api/v1/health"),
      probeService(deps.analyticsService, "/health"),
      probeService(deps.redirectService, "/health"),
    ]);

    const allHealthy = urlOk && analyticsOk && redirectOk;
    return c.json(
      {
        success: allHealthy,
        data: {
          status: allHealthy ? "ok" : "degraded",
          services: {
            "url-service": urlOk ? "ok" : "unavailable",
            "analytics-service": analyticsOk ? "ok" : "unavailable",
            "redirect-service": redirectOk ? "ok" : "unavailable",
          },
          timestamp: new Date(now()).toISOString(),
        },
      },
      allHealthy ? 200 : 503
    );
  });

  app.all("*", async (c) => {
    const url = new URL(c.req.url);
    const { pathname } = url;

    if (
      pathname === "/api/v1/urls" ||
      pathname.startsWith("/api/v1/urls/") ||
      pathname === "/api/v1/health" ||
      pathname.startsWith("/api/v1/health/")
    ) {
      return deps.urlService.fetch(c.req.raw);
    }

    if (pathname === "/api/v1/analytics" || pathname.startsWith("/api/v1/analytics/")) {
      return deps.analyticsService.fetch(c.req.raw);
    }

    if (pathname === "/api" || pathname.startsWith("/api/")) {
      return c.json(
        {
          success: false,
          error: {
            code: "NOT_FOUND",
            message: "Route not found",
          },
        },
        404
      );
    }

    return deps.redirectService.fetch(c.req.raw);
  });

  return app;
}
