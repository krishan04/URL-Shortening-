import type { CachedUrlPayload } from "./types.js";

export const DEFAULT_CACHE_TTL_SECONDS = 3600;
export const NEGATIVE_CACHE_TTL_SECONDS = 45;

export type CacheLookupResult =
  | { status: "HIT"; payload: CachedUrlPayload }
  | { status: "NOT_FOUND_CACHED" }
  | { status: "MISS" };

type CacheEnvelope = { kind: "FOUND"; data: CachedUrlPayload } | { kind: "NOT_FOUND" };

export interface UrlCache {
  getCachedUrl(shortCode: string): Promise<CacheLookupResult>;
  setCachedUrl(shortCode: string, payload: CachedUrlPayload): Promise<void>;
  setNegativeCache(shortCode: string, ttlSeconds?: number): Promise<void>;
  invalidateCachedUrl(shortCode: string): Promise<void>;
  ping(): Promise<boolean>;
}

export interface UpstashRedisConfig {
  restUrl: string;
  restToken: string;
}

export interface UpstashCacheOptions {
  fetchFn?: typeof fetch;
  now?: () => number;
  logger?: Pick<Console, "warn">;
  defaultTtlSeconds?: number;
  negativeTtlSeconds?: number;
}

export function cacheKeyForShortCode(shortCode: string): string {
  return `url:${shortCode}`;
}

export function computeCacheTtlSeconds(
  expiresAt: string | null,
  nowMs: number = Date.now(),
  maxTtlSeconds: number = DEFAULT_CACHE_TTL_SECONDS
): number {
  if (expiresAt === null) {
    return maxTtlSeconds;
  }

  const expiresMs = Date.parse(expiresAt);
  if (Number.isNaN(expiresMs)) {
    return 0;
  }

  const remainingSeconds = Math.floor((expiresMs - nowMs) / 1000);
  if (remainingSeconds <= 0) {
    return 0;
  }

  return Math.min(maxTtlSeconds, remainingSeconds);
}

function parseEnvelope(raw: unknown): CacheLookupResult {
  if (typeof raw !== "string" || raw.length === 0) {
    return { status: "MISS" };
  }

  try {
    const parsed = JSON.parse(raw) as Partial<CacheEnvelope>;
    if (parsed.kind === "NOT_FOUND") {
      return { status: "NOT_FOUND_CACHED" };
    }
    if (parsed.kind === "FOUND" && parsed.data && typeof parsed.data.originalUrl === "string") {
      return { status: "HIT", payload: parsed.data };
    }
  } catch {
    return { status: "MISS" };
  }

  return { status: "MISS" };
}

export function createUpstashUrlCache(
  config: UpstashRedisConfig,
  options: UpstashCacheOptions = {}
): UrlCache {
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? Date.now;
  const logger = options.logger ?? console;
  const defaultTtl = options.defaultTtlSeconds ?? DEFAULT_CACHE_TTL_SECONDS;
  const negativeTtl = options.negativeTtlSeconds ?? NEGATIVE_CACHE_TTL_SECONDS;
  const endpoint = config.restUrl.replace(/\/+$/, "");

  async function executeCommand<T = unknown>(command: (string | number)[]): Promise<T | null> {
    try {
      const response = await fetchFn(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.restToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(command),
      });

      if (!response.ok) {
        logger.warn(`upstash_redis_http_error status=${response.status}`);
        return null;
      }

      const body = (await response.json()) as { result?: T; error?: string };
      if (body.error) {
        logger.warn(`upstash_redis_command_error message=${body.error}`);
        return null;
      }

      return body.result ?? null;
    } catch (err) {
      logger.warn(
        `upstash_redis_network_error message=${err instanceof Error ? err.message : "unknown"}`
      );
      return null;
    }
  }

  return {
    async getCachedUrl(shortCode) {
      const raw = await executeCommand<string | null>(["GET", cacheKeyForShortCode(shortCode)]);
      return parseEnvelope(raw);
    },

    async setCachedUrl(shortCode, payload) {
      const ttl = computeCacheTtlSeconds(payload.expiresAt, now(), defaultTtl);
      if (ttl <= 0) {
        return;
      }
      const envelope: CacheEnvelope = { kind: "FOUND", data: payload };
      await executeCommand([
        "SET",
        cacheKeyForShortCode(shortCode),
        JSON.stringify(envelope),
        "EX",
        ttl,
      ]);
    },

    async setNegativeCache(shortCode, ttlSeconds = negativeTtl) {
      if (ttlSeconds <= 0) {
        return;
      }
      const envelope: CacheEnvelope = { kind: "NOT_FOUND" };
      await executeCommand([
        "SET",
        cacheKeyForShortCode(shortCode),
        JSON.stringify(envelope),
        "EX",
        ttlSeconds,
      ]);
    },

    async invalidateCachedUrl(shortCode) {
      await executeCommand(["DEL", cacheKeyForShortCode(shortCode)]);
    },

    async ping() {
      const res = await executeCommand<string>(["PING"]);
      return res === "PONG";
    },
  };
}

export function createNoopUrlCache(): UrlCache {
  return {
    async getCachedUrl() {
      return { status: "MISS" };
    },
    async setCachedUrl() {},
    async setNegativeCache() {},
    async invalidateCachedUrl() {},
    async ping() {
      return true;
    },
  };
}

export function createInMemoryUrlCache(now: () => number = Date.now): UrlCache & {
  entries: Map<string, { value: string; expiresAtMs: number }>;
} {
  const entries = new Map<string, { value: string; expiresAtMs: number }>();

  return {
    entries,
    async getCachedUrl(shortCode) {
      const key = cacheKeyForShortCode(shortCode);
      const entry = entries.get(key);
      if (!entry) {
        return { status: "MISS" };
      }
      if (entry.expiresAtMs <= now()) {
        entries.delete(key);
        return { status: "MISS" };
      }
      return parseEnvelope(entry.value);
    },

    async setCachedUrl(shortCode, payload) {
      const ttl = computeCacheTtlSeconds(payload.expiresAt, now());
      if (ttl <= 0) {
        return;
      }
      const envelope: CacheEnvelope = { kind: "FOUND", data: payload };
      entries.set(cacheKeyForShortCode(shortCode), {
        value: JSON.stringify(envelope),
        expiresAtMs: now() + ttl * 1000,
      });
    },

    async setNegativeCache(shortCode, ttlSeconds = NEGATIVE_CACHE_TTL_SECONDS) {
      if (ttlSeconds <= 0) {
        return;
      }
      const envelope: CacheEnvelope = { kind: "NOT_FOUND" };
      entries.set(cacheKeyForShortCode(shortCode), {
        value: JSON.stringify(envelope),
        expiresAtMs: now() + ttlSeconds * 1000,
      });
    },

    async invalidateCachedUrl(shortCode) {
      entries.delete(cacheKeyForShortCode(shortCode));
    },

    async ping() {
      return true;
    },
  };
}
