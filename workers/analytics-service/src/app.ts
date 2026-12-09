import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import {
  AppError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
  assertOwner,
  parseShortCodeParam,
  readTrustedActor,
  type ClickEventMessage,
  type D1ShortUrlRepository,
} from "@url-shortener/shared";

export interface AnalyticsServiceDeps {
  repository: D1ShortUrlRepository;
  internalGatewaySecret: string;
  frontendOrigin?: string;
  now?: () => number;
}

export const clickEventSchema = z.object({
  shortUrlId: z.number().int().positive(),
  shortCode: z.string().min(1).max(64),
  clickedAt: z.string().min(1),
  country: z.string().nullable().default(null),
  referer: z.string().nullable().default(null),
  userAgent: z.string().nullable().default(null),
});

export function filterValidClickEvents(rawItems: unknown[]): ClickEventMessage[] {
  const valid: ClickEventMessage[] = [];
  for (const item of rawItems) {
    const parsed = clickEventSchema.safeParse(item);
    if (parsed.success) {
      valid.push(parsed.data);
    }
  }
  return valid;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function createAnalyticsApp(deps: AnalyticsServiceDeps): Hono {
  const now = deps.now ?? Date.now;
  const app = new Hono();

  if (deps.frontendOrigin) {
    app.use(
      "*",
      cors({
        origin: deps.frontendOrigin,
        credentials: true,
      })
    );
  }

  function healthResponse(c: Context) {
    return c.json({
      success: true,
      data: {
        status: "ok",
        service: "analytics-service",
        timestamp: new Date(now()).toISOString(),
      },
    });
  }

  app.get("/health", healthResponse);
  app.get("/api/v1/analytics/health", healthResponse);

  app.post("/internal/clicks", async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw ValidationError("Request body contains invalid JSON", "INVALID_JSON");
    }

    const rawEvents = Array.isArray(body)
      ? body
      : body && typeof body === "object" && Array.isArray((body as { events?: unknown }).events)
        ? (body as { events: unknown[] }).events
        : [body];

    const validEvents = filterValidClickEvents(rawEvents);
    if (validEvents.length === 0) {
      throw ValidationError("No valid click events provided", "INVALID_CLICK_EVENTS");
    }

    await deps.repository.insertClickBatch(validEvents);
    return c.json({ success: true, data: { accepted: validEvents.length } }, 202);
  });

  app.get("/api/v1/analytics/:shortCode", async (c) => {
    if (!deps.internalGatewaySecret || deps.internalGatewaySecret.trim().length === 0) {
      throw ServiceUnavailableError("Gateway authentication is not configured");
    }
    const actor = readTrustedActor(c.req.raw.headers, deps.internalGatewaySecret);

    const parsedCode = parseShortCodeParam(c.req.param("shortCode"));
    if (!parsedCode.success) {
      throw ValidationError(
        parsedCode.error.issues.map((issue) => issue.message).join("; "),
        "INVALID_SHORT_CODE"
      );
    }

    const record = await deps.repository.findByShortCodeForManagement(parsedCode.data);
    if (!record) {
      throw NotFoundError("Short code not found");
    }

    assertOwner(record.ownerId, actor.ownerId);

    const days = parsePositiveInt(c.req.query("days"), 30);
    const topLimit = parsePositiveInt(c.req.query("topLimit"), 10);
    const summary = await deps.repository.getAnalyticsSummary(record.shortCode, {
      days,
      topLimit,
      now,
    });

    return c.json({ success: true, data: summary }, 200);
  });

  app.notFound((c) => {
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
  });

  app.onError((err, c) => {
    if (err instanceof AppError) {
      return c.json(
        {
          success: false,
          error: {
            code: err.code,
            message: err.message,
          },
        },
        err.status as 400 | 401 | 403 | 404 | 500 | 503
      );
    }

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
