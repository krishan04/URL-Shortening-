import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import {
  AppError,
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
  assertOwner,
  parseCreateUrlRequest,
  parseCustomCode,
  parseShortCodeParam,
  parseUpdateExpirationRequest,
  readTrustedActor,
  validateExpirationUpdatePolicy,
  validateExpiresAtPolicy,
  type ActorContext,
  type AllocatedId,
  type CachedUrlPayload,
  type CreateUrlData,
  type D1ShortUrlRepository,
  type PaginatedUrlsData,
  type ShortCodeAvailabilityData,
  type ShortUrlRecord,
  type UrlCache,
  type UrlMetadataData,
} from "@url-shortener/shared";

function isUniqueConstraintError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return message.includes("UNIQUE constraint failed") || message.includes("SQLITE_CONSTRAINT");
}

export interface IdAllocatorClient {
  allocateId(): Promise<AllocatedId>;
}

export interface UrlServiceDeps {
  repository: D1ShortUrlRepository;
  idAllocator: IdAllocatorClient;
  cache: UrlCache;
  checkDbReady: () => Promise<boolean>;
  shortUrlBase: string;
  internalGatewaySecret: string;
  frontendOrigin?: string;
  now?: () => number;
}

function normalizeBaseUrl(base: string): string {
  return base.replace(/\/+$/, "");
}

function toMetadata(record: ShortUrlRecord): UrlMetadataData {
  return {
    shortCode: record.shortCode,
    longUrl: record.originalUrl,
    status: record.status,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    expiresAt: record.expiresAt,
  };
}

function toCachedPayload(record: ShortUrlRecord): CachedUrlPayload {
  return {
    id: record.id,
    originalUrl: record.originalUrl,
    status: record.status,
    expiresAt: record.expiresAt,
    deletedAt: record.deletedAt,
  };
}

function validateShortCode(raw: string | undefined): string {
  const parsed = parseShortCodeParam(raw ?? "");
  if (!parsed.success) {
    throw ValidationError(
      parsed.error.issues.map((issue) => issue.message).join("; "),
      "INVALID_SHORT_CODE"
    );
  }
  return parsed.data;
}

async function parseJsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw ValidationError("Request body contains invalid JSON", "INVALID_JSON");
  }
}

export function createUrlApp(deps: UrlServiceDeps): Hono {
  const now = deps.now ?? Date.now;
  const shortUrlBase = normalizeBaseUrl(deps.shortUrlBase);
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

  async function requireActor(c: Context): Promise<ActorContext> {
    if (!deps.internalGatewaySecret || deps.internalGatewaySecret.trim().length === 0) {
      throw ServiceUnavailableError("Gateway authentication is not configured");
    }
    return readTrustedActor(c.req.raw.headers, deps.internalGatewaySecret);
  }

  async function requireOwnedActiveRecord(
    shortCodeRaw: string | undefined,
    actor: ActorContext
  ): Promise<ShortUrlRecord> {
    const shortCode = validateShortCode(shortCodeRaw);
    const record = await deps.repository.findByShortCodeForManagement(shortCode);
    if (!record) {
      throw NotFoundError("Short code not found");
    }
    assertOwner(record.ownerId, actor.ownerId);
    if (record.deletedAt !== null) {
      throw NotFoundError("Short code not found");
    }
    return record;
  }

  app.get("/api/v1/health", (c) => {
    return c.json({
      success: true,
      data: {
        status: "ok",
        service: "url-service",
        timestamp: new Date(now()).toISOString(),
      },
    });
  });

  app.get("/api/v1/health/ready", async (c) => {
    const [dbReady, cacheReady] = await Promise.all([
      deps.checkDbReady().catch(() => false),
      deps.cache.ping().catch(() => false),
    ]);

    if (!dbReady || !cacheReady) {
      throw ServiceUnavailableError("Database or cache is unavailable");
    }

    return c.json({
      success: true,
      data: {
        status: "ready",
        service: "url-service",
        timestamp: new Date(now()).toISOString(),
      },
    });
  });

  app.get("/api/v1/urls", async (c) => {
    const actor = await requireActor(c);
    const limitRaw = Number(c.req.query("limit") ?? "20");
    const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(50, limitRaw) : 20;
    const cursor = c.req.query("cursor") || undefined;

    const { items, nextCursor } = await deps.repository.listByOwner(actor.ownerId, {
      limit,
      cursor,
    });

    const data: PaginatedUrlsData = {
      items: items.map((record) => ({
        shortCode: record.shortCode,
        shortUrl: `${shortUrlBase}/${record.shortCode}`,
        longUrl: record.originalUrl,
        status: record.status,
        createdAt: record.createdAt,
        expiresAt: record.expiresAt,
      })),
      nextCursor,
    };

    return c.json({ success: true, data }, 200);
  });

  app.post("/api/v1/urls", async (c) => {
    const actor = await requireActor(c);
    const body = await parseJsonBody(c);
    const parsed = parseCreateUrlRequest(body);
    if (!parsed.success) {
      const details = parsed.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ");
      throw ValidationError(details, "INVALID_CREATE_URL_REQUEST");
    }

    const policyError = validateExpiresAtPolicy(parsed.data.expiresAt, now);
    if (policyError !== null) {
      throw ValidationError(policyError, "INVALID_EXPIRES_AT");
    }

    const customCode = parsed.data.customCode;
    let created: ShortUrlRecord | null = null;

    if (customCode) {
      const existing = await deps.repository.findByShortCodeForManagement(customCode);
      if (existing) {
        throw ConflictError("Short code is already taken", "SHORT_CODE_TAKEN");
      }

      const allocated = await deps.idAllocator.allocateId();
      const numericId = Number(allocated.id);
      if (!Number.isSafeInteger(numericId)) {
        throw new Error("Allocated identifier exceeds safe integer range");
      }

      try {
        created = await deps.repository.create({
          id: numericId,
          shortCode: customCode,
          originalUrl: parsed.data.longUrl,
          ownerId: actor.ownerId,
          expiresAt: parsed.data.expiresAt ?? null,
          status: "ACTIVE",
        });
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          throw ConflictError("Short code is already taken", "SHORT_CODE_TAKEN");
        }
        throw err;
      }
    } else {
      for (let attempt = 0; attempt < 3; attempt++) {
        const allocated = await deps.idAllocator.allocateId();
        const numericId = Number(allocated.id);
        if (!Number.isSafeInteger(numericId)) {
          throw new Error("Allocated identifier exceeds safe integer range");
        }

        try {
          created = await deps.repository.create({
            id: numericId,
            shortCode: allocated.shortCode,
            originalUrl: parsed.data.longUrl,
            ownerId: actor.ownerId,
            expiresAt: parsed.data.expiresAt ?? null,
            status: "ACTIVE",
          });
          break;
        } catch (err) {
          if (isUniqueConstraintError(err) && attempt < 2) {
            continue;
          }
          throw err;
        }
      }
    }

    if (!created) {
      throw new Error("Failed to allocate unique short code");
    }

    await deps.cache.setCachedUrl(created.shortCode, toCachedPayload(created));

    const data: CreateUrlData = {
      shortCode: created.shortCode,
      shortUrl: `${shortUrlBase}/${created.shortCode}`,
      longUrl: created.originalUrl,
      status: created.status,
      createdAt: created.createdAt,
      expiresAt: created.expiresAt,
    };

    return c.json({ success: true, data }, 201);
  });

  app.get("/api/v1/urls/:shortCode/availability", async (c) => {
    const raw = c.req.param("shortCode") ?? "";
    const parsed = parseCustomCode(raw);
    if (!parsed.success) {
      const data: ShortCodeAvailabilityData = {
        shortCode: raw,
        available: false,
        reason: parsed.error.issues.map((issue) => issue.message).join("; "),
      };
      return c.json({ success: true, data }, 200);
    }

    const existing = await deps.repository.findByShortCodeForManagement(parsed.data);
    const data: ShortCodeAvailabilityData = existing
      ? {
          shortCode: parsed.data,
          available: false,
          reason: "Short code is already taken",
        }
      : {
          shortCode: parsed.data,
          available: true,
        };

    return c.json({ success: true, data }, 200);
  });

  app.get("/api/v1/urls/:shortCode", async (c) => {
    const shortCode = validateShortCode(c.req.param("shortCode"));
    const record = await deps.repository.findByShortCode(shortCode);
    if (!record) {
      throw NotFoundError("Short code not found");
    }

    return c.json({ success: true, data: toMetadata(record) }, 200);
  });

  app.patch("/api/v1/urls/:shortCode/disable", async (c) => {
    const actor = await requireActor(c);
    const existing = await requireOwnedActiveRecord(c.req.param("shortCode"), actor);
    const updated = await deps.repository.updateStatus(existing.shortCode, "DISABLED");
    if (!updated) {
      throw NotFoundError("Short code not found");
    }

    await deps.cache.invalidateCachedUrl(existing.shortCode);
    return c.json({ success: true, data: toMetadata(updated) }, 200);
  });

  app.patch("/api/v1/urls/:shortCode/enable", async (c) => {
    const actor = await requireActor(c);
    const existing = await requireOwnedActiveRecord(c.req.param("shortCode"), actor);
    const updated = await deps.repository.updateStatus(existing.shortCode, "ACTIVE");
    if (!updated) {
      throw NotFoundError("Short code not found");
    }

    await deps.cache.invalidateCachedUrl(existing.shortCode);
    return c.json({ success: true, data: toMetadata(updated) }, 200);
  });

  app.delete("/api/v1/urls/:shortCode", async (c) => {
    const actor = await requireActor(c);
    const existing = await requireOwnedActiveRecord(c.req.param("shortCode"), actor);
    const deleted = await deps.repository.softDelete(existing.shortCode);
    if (!deleted) {
      throw NotFoundError("Short code not found");
    }

    await deps.cache.invalidateCachedUrl(existing.shortCode);
    return c.json({ success: true, data: { deleted: true } }, 200);
  });

  app.patch("/api/v1/urls/:shortCode/expiration", async (c) => {
    const actor = await requireActor(c);
    const existing = await requireOwnedActiveRecord(c.req.param("shortCode"), actor);
    const body = await parseJsonBody(c);
    const parsed = parseUpdateExpirationRequest(body);
    if (!parsed.success) {
      const details = parsed.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ");
      throw ValidationError(details, "INVALID_EXPIRATION_REQUEST");
    }

    const policyError = validateExpirationUpdatePolicy(parsed.data.expiresAt, now);
    if (policyError !== null) {
      throw ValidationError(policyError, "INVALID_EXPIRES_AT");
    }

    const updated = await deps.repository.updateExpiration(
      existing.shortCode,
      parsed.data.expiresAt
    );
    if (!updated) {
      throw NotFoundError("Short code not found");
    }

    await deps.cache.invalidateCachedUrl(existing.shortCode);
    return c.json({ success: true, data: toMetadata(updated) }, 200);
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
        err.status as 400 | 401 | 403 | 404 | 409 | 500 | 503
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
