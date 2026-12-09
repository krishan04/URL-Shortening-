import type { ShortUrl } from "@prisma/client";

/**
 * Public response shape for URL creation. `shortUrl` is the canonical URL
 * built from the configured SHORT_URL_BASE and is never derived from the
 * request's Host header.
 */
export interface CreateUrlData {
  shortCode: string;
  shortUrl: string;
  longUrl: string;
  status: ShortUrlStatus;
  createdAt: string;
  expiresAt: string | null;
}

export interface UrlMetadataData {
  shortCode: string;
  longUrl: string;
  status: ShortUrlStatus;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
}

export type ShortUrlStatus = "ACTIVE" | "DISABLED";

/**
 * Minimal repository contract the service depends on.
 */
export interface UrlRepository {
  create(input: {
    originalUrl: string;
    expiresAt?: Date | null;
    status?: ShortUrlStatus;
  }): Promise<ShortUrl>;
  findByShortCode(shortCode: string): Promise<ShortUrl | null>;
  findByShortCodeForManagement(shortCode: string): Promise<ShortUrl | null>;
  disable(shortCode: string): Promise<ShortUrl | null>;
  enable(shortCode: string): Promise<ShortUrl | null>;
  softDelete(shortCode: string): Promise<boolean>;
  updateExpiration(shortCode: string, expiresAt: Date | null): Promise<ShortUrl | null>;
}

export interface CreateUrlOptions {
  /** Base URL used to build canonical short URLs. */
  shortUrlBase: string;
  /**
   * Clock used for expiration boundary checks. Defaults to Date.now so tests
   * can pin the comparison to a deterministic instant.
   */
  now?: () => number;
}

export interface CreateShortUrlInput {
  originalUrl: string;
  expiresAt?: Date | null;
  status?: ShortUrlStatus;
}

export interface ActorContext {
  ownerId?: string | null;
}

export interface UrlService {
  createUrl(
    longUrl: string,
    expiresAt: string | undefined,
    options: { shortUrlBase: string }
  ): Promise<CreateUrlData>;
  getMetadata(shortCode: string): Promise<UrlMetadataData | null>;
  resolveForRedirect(
    shortCode: string
  ): Promise<{ originalUrl: string; shortUrlId: bigint } | null>;
  disableUrl(shortCode: string, actor?: ActorContext): Promise<UrlMetadataData | null>;
  enableUrl(shortCode: string, actor?: ActorContext): Promise<UrlMetadataData | null>;
  softDeleteUrl(shortCode: string, actor?: ActorContext): Promise<boolean>;
  updateExpiration(
    shortCode: string,
    expiresAt: string | null,
    actor?: ActorContext
  ): Promise<UrlMetadataData | null>;
}
