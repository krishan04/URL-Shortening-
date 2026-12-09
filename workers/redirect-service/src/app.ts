import { Hono, type Context } from "hono";
import {
  parseShortCodeParam,
  type CachedUrlPayload,
  type ClickEventMessage,
  type D1ShortUrlRepository,
  type UrlCache,
} from "@url-shortener/shared";

export interface RedirectServiceDeps {
  repository: Pick<D1ShortUrlRepository, "findByShortCode">;
  cache: UrlCache;
  emitClick: (event: ClickEventMessage) => Promise<void>;
  waitUntil: (promise: Promise<unknown>) => void;
  now?: () => number;
  logger?: Pick<Console, "warn">;
}

function notFoundJson(c: Context) {
  return c.json(
    {
      success: false,
      error: {
        code: "NOT_FOUND",
        message: "Short code not found",
      },
    },
    404
  );
}

function isLinkActive(payload: CachedUrlPayload, nowMs: number): boolean {
  if (payload.deletedAt !== null || payload.status !== "ACTIVE") {
    return false;
  }
  if (payload.expiresAt !== null) {
    const expiresMs = Date.parse(payload.expiresAt);
    if (Number.isNaN(expiresMs) || expiresMs <= nowMs) {
      return false;
    }
  }
  return true;
}

export function createRedirectApp(deps: RedirectServiceDeps): Hono {
  const now = deps.now ?? Date.now;
  const logger = deps.logger ?? console;
  const app = new Hono();

  app.get("/health", (c) => {
    return c.json({
      success: true,
      data: {
        status: "ok",
        service: "redirect-service",
        timestamp: new Date(now()).toISOString(),
      },
    });
  });

  app.get("/:shortCode", async (c) => {
    const parsedCode = parseShortCodeParam(c.req.param("shortCode"));
    if (!parsedCode.success) {
      return notFoundJson(c);
    }

    const shortCode = parsedCode.data;
    const cacheLookup = await deps.cache.getCachedUrl(shortCode);

    if (cacheLookup.status === "NOT_FOUND_CACHED") {
      return notFoundJson(c);
    }

    let payload: CachedUrlPayload | null = null;
    if (cacheLookup.status === "HIT") {
      payload = cacheLookup.payload;
    } else {
      const record = await deps.repository.findByShortCode(shortCode);
      if (!record) {
        deps.waitUntil(
          deps.cache.setNegativeCache(shortCode).catch((err) => {
            logger.warn(
              `negative_cache_write_failed message=${err instanceof Error ? err.message : "unknown"}`
            );
          })
        );
        return notFoundJson(c);
      }

      payload = {
        id: record.id,
        originalUrl: record.originalUrl,
        status: record.status,
        expiresAt: record.expiresAt,
        deletedAt: record.deletedAt,
      };

      deps.waitUntil(
        deps.cache.setCachedUrl(shortCode, payload).catch((err) => {
          logger.warn(
            `cache_warm_failed message=${err instanceof Error ? err.message : "unknown"}`
          );
        })
      );
    }

    const nowMs = now();
    if (!isLinkActive(payload, nowMs)) {
      return notFoundJson(c);
    }

    const cfInfo = (c.req.raw as Request & { cf?: { country?: string } }).cf;
    const clickEvent: ClickEventMessage = {
      shortUrlId: payload.id,
      shortCode,
      clickedAt: new Date(nowMs).toISOString(),
      country: cfInfo?.country ?? null,
      referer: c.req.header("Referer") ?? null,
      userAgent: c.req.header("User-Agent") ?? null,
    };

    deps.waitUntil(
      deps.emitClick(clickEvent).catch((err) => {
        logger.warn(`click_emit_failed message=${err instanceof Error ? err.message : "unknown"}`);
      })
    );

    return new Response(null, {
      status: 302,
      headers: {
        Location: payload.originalUrl,
        "Cache-Control": "no-store",
      },
    });
  });

  app.notFound(notFoundJson);

  app.onError((_err, c) => {
    return c.json(
      {
        success: false,
        error: {
          code: "INTERNAL_SERVER_ERROR",
          message: "An unexpected error occurred",
        },
      },
      500
    );
  });

  return app;
}
