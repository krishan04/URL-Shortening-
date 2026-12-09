import type { ShortUrl } from "@prisma/client";
import { ShortCodeConflictError } from "./short-url.repository.js";
import type {
  CreateUrlData,
  ShortUrlStatus,
  UrlMetadataData,
  UrlRepository,
  UrlService,
} from "./urls.types.js";
import {
  parseCreateUrlRequest,
  parseShortCodeParam,
  parseUpdateExpirationRequest,
  validateExpirationUpdatePolicy,
  validateExpiresAtPolicy,
} from "./urls.validation.js";
import { ValidationError, ServiceUnavailableError } from "../../shared/errors/app-error.js";

/**
 * Recognized Prisma/PostgreSQL connectivity error codes.
 *
 * P1000: authentication failed
 * P1001: can't reach the database server
 * P1002: connection timed out
 * P1003: connection closed
 * P1012: schema engine connection issue
 *
 * Only these availability failures become 503. Every other Prisma error
 * (constraint violations, query errors, etc.) is an unexpected internal
 * failure and stays a 500 so it is not misreported as a client error.
 */
const CONNECTIVITY_CODES = new Set(["P1000", "P1001", "P1002", "P1003", "P1012"]);

function isConnectivityError(err: unknown): boolean {
  const known = err as { code?: string };
  return typeof known.code === "string" && CONNECTIVITY_CODES.has(known.code);
}

/**
 * Build a canonical short URL from the configured base and a short code.
 * The base is normalized (no trailing slash) by the environment validator.
 */
function buildShortUrl(base: string, shortCode: string): string {
  return `${base}/${shortCode}`;
}

function toIso(date: Date): string {
  return date.toISOString();
}

function toMetadata(record: ShortUrl): UrlMetadataData {
  return {
    shortCode: record.shortCode,
    longUrl: record.originalUrl,
    status: record.status as ShortUrlStatus,
    createdAt: toIso(record.createdAt),
    updatedAt: toIso(record.updatedAt),
    expiresAt: record.expiresAt ? toIso(record.expiresAt) : null,
  };
}

function parseValidShortCode(shortCode: string): string {
  const parsed = parseShortCodeParam(shortCode);
  if (!parsed.success) {
    throw ValidationError(
      parsed.error.issues.map((issue) => issue.message).join("; "),
      "INVALID_SHORT_CODE"
    );
  }
  return parsed.data;
}

async function withConnectivityHandling<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (err) {
    if (isConnectivityError(err)) {
      throw ServiceUnavailableError("Database is unavailable", "SERVICE_UNAVAILABLE");
    }
    throw err;
  }
}

/**
 * Service implementing URL creation, metadata retrieval, redirect resolution,
 * and lifecycle management.
 *
 * Persistence is delegated to the Phase 2 repository, which allocates the
 * sequence value, computes the Base62 code, and inserts the row in a single
 * transaction. No partially created record can ever be visible.
 */
export function createUrlService(
  repository: UrlRepository,
  options: { now?: () => number } = {}
): UrlService {
  const now = options.now ?? Date.now;

  return {
    async createUrl(longUrl, expiresAt, createOptions): Promise<CreateUrlData> {
      const request = parseCreateUrlRequest({ longUrl, expiresAt });
      if (!request.success) {
        const details = request.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; ");
        throw ValidationError(details, "INVALID_CREATE_URL_REQUEST");
      }

      // Enforce the expiration policy with the injectable clock so boundary
      // tests are deterministic.
      const policyError = validateExpiresAtPolicy(request.data.expiresAt, now);
      if (policyError !== null) {
        throw ValidationError(policyError, "INVALID_EXPIRES_AT");
      }

      const expiresAtDate = request.data.expiresAt ? new Date(request.data.expiresAt) : null;

      let created: ShortUrl;
      try {
        created = await repository.create({
          originalUrl: request.data.longUrl,
          expiresAt: expiresAtDate,
          status: "ACTIVE",
        });
      } catch (err) {
        if (err instanceof ShortCodeConflictError) {
          // Collisions are impossible by construction (codes are a pure
          // function of a globally-unique sequence value), so this is a
          // safety-net path. Surface it as an availability failure with a
          // retry hint rather than a client error.
          throw ServiceUnavailableError(
            "A short code conflict occurred; retry the operation",
            "SHORT_CODE_CONFLICT"
          );
        }
        if (isConnectivityError(err)) {
          throw ServiceUnavailableError("Database is unavailable", "SERVICE_UNAVAILABLE");
        }
        throw err;
      }

      return {
        shortCode: created.shortCode,
        shortUrl: buildShortUrl(createOptions.shortUrlBase, created.shortCode),
        longUrl: created.originalUrl,
        status: created.status as ShortUrlStatus,
        createdAt: toIso(created.createdAt),
        expiresAt: created.expiresAt ? toIso(created.expiresAt) : null,
      };
    },

    async getMetadata(shortCode): Promise<UrlMetadataData | null> {
      const validCode = parseValidShortCode(shortCode);
      const record = await withConnectivityHandling(() => repository.findByShortCode(validCode));
      return record ? toMetadata(record) : null;
    },

    async resolveForRedirect(
      shortCode
    ): Promise<{ originalUrl: string; shortUrlId: bigint } | null> {
      const validCode = parseValidShortCode(shortCode);
      const record = await withConnectivityHandling(() => repository.findByShortCode(validCode));

      if (record === null || record.deletedAt !== null || record.status !== "ACTIVE") {
        return null;
      }

      if (record.expiresAt !== null && record.expiresAt.getTime() <= now()) {
        return null;
      }

      return {
        originalUrl: record.originalUrl,
        shortUrlId: record.id,
      };
    },

    async disableUrl(shortCode): Promise<UrlMetadataData | null> {
      const validCode = parseValidShortCode(shortCode);
      const updated = await withConnectivityHandling(() => repository.disable(validCode));
      return updated ? toMetadata(updated) : null;
    },

    async enableUrl(shortCode): Promise<UrlMetadataData | null> {
      const validCode = parseValidShortCode(shortCode);
      const updated = await withConnectivityHandling(() => repository.enable(validCode));
      return updated ? toMetadata(updated) : null;
    },

    async softDeleteUrl(shortCode): Promise<boolean> {
      const validCode = parseValidShortCode(shortCode);
      return withConnectivityHandling(() => repository.softDelete(validCode));
    },

    async updateExpiration(shortCode, expiresAt): Promise<UrlMetadataData | null> {
      const validCode = parseValidShortCode(shortCode);
      const parsed = parseUpdateExpirationRequest({ expiresAt });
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

      const nextExpiresAt = parsed.data.expiresAt === null ? null : new Date(parsed.data.expiresAt);
      const updated = await withConnectivityHandling(() =>
        repository.updateExpiration(validCode, nextExpiresAt)
      );
      return updated ? toMetadata(updated) : null;
    },
  };
}
