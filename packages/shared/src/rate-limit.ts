import type { UpstashRedisConfig } from "./redis-cache.js";

export interface RateLimitRule {
  scope: string;
  key: string;
  limit: number;
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
}

export interface RateLimiter {
  check(rule: RateLimitRule): Promise<RateLimitResult>;
  ping?(): Promise<boolean>;
}

export interface UpstashRateLimiterOptions {
  fetchFn?: typeof fetch;
  logger?: Pick<Console, "warn">;
}

/**
 * Builds the Redis key for fixed-window counters (e.g. `ratelimit:url_availability:<ip>`).
 */
export function rateLimitCounterKey(scope: string, key: string): string {
  return `ratelimit:${scope}:${key}`;
}

function normalizeWindowSeconds(windowSeconds: number): number {
  return Math.max(1, Math.ceil(windowSeconds));
}

function normalizeLimit(limit: number): number {
  return Math.max(0, Math.floor(limit));
}

/**
 * Creates an Upstash Redis REST-backed fixed-window rate limiter.
 * Fails open on transient Redis network/HTTP errors so Redis blips do not block traffic.
 */
export function createUpstashRateLimiter(
  config: UpstashRedisConfig,
  options: UpstashRateLimiterOptions = {}
): RateLimiter {
  const fetchFn = options.fetchFn ?? fetch;
  const logger = options.logger ?? console;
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
        logger.warn(`upstash_ratelimit_http_error status=${response.status}`);
        return null;
      }

      const body = (await response.json()) as { result?: T; error?: string };
      if (body.error) {
        logger.warn(`upstash_ratelimit_command_error message=${body.error}`);
        return null;
      }

      return body.result ?? null;
    } catch (err) {
      logger.warn(
        `upstash_ratelimit_network_error message=${err instanceof Error ? err.message : "unknown"}`
      );
      return null;
    }
  }

  return {
    async check(rule) {
      const limit = normalizeLimit(rule.limit);
      const windowSeconds = normalizeWindowSeconds(rule.windowSeconds);
      if (limit === 0) {
        return { allowed: false, limit: 0, remaining: 0, resetSeconds: windowSeconds };
      }

      const redisKey = rateLimitCounterKey(rule.scope, rule.key);
      const count = await executeCommand<number>(["INCR", redisKey]);
      if (typeof count !== "number" || !Number.isFinite(count)) {
        // Fail open when Redis is unreachable or returns a malformed response.
        return {
          allowed: true,
          limit,
          remaining: limit,
          resetSeconds: windowSeconds,
        };
      }

      let resetSeconds = windowSeconds;
      if (count === 1) {
        await executeCommand(["EXPIRE", redisKey, windowSeconds]);
      } else if (count > limit) {
        const ttl = await executeCommand<number>(["TTL", redisKey]);
        if (typeof ttl === "number") {
          if (ttl === -1) {
            // Heal keys missing a TTL (e.g., crash between INCR and EXPIRE).
            await executeCommand(["EXPIRE", redisKey, windowSeconds]);
          } else if (ttl > 0) {
            resetSeconds = ttl;
          }
        }
      }

      return {
        allowed: count <= limit,
        limit,
        remaining: Math.max(0, limit - count),
        resetSeconds,
      };
    },

    async ping() {
      const res = await executeCommand<string>(["PING"]);
      return res === "PONG";
    },
  };
}

/**
 * In-memory fixed-window rate limiter for local fallback without Redis and deterministic tests.
 */
export function createInMemoryRateLimiter(now: () => number = Date.now): RateLimiter {
  const buckets = new Map<string, { count: number; expiresAtMs: number }>();

  function sweepExpired(currentMs: number): void {
    for (const [k, entry] of buckets.entries()) {
      if (entry.expiresAtMs <= currentMs) {
        buckets.delete(k);
      }
    }
  }

  return {
    async check(rule) {
      const limit = normalizeLimit(rule.limit);
      const windowSeconds = normalizeWindowSeconds(rule.windowSeconds);
      if (limit === 0) {
        return { allowed: false, limit: 0, remaining: 0, resetSeconds: windowSeconds };
      }

      const currentMs = now();
      if (buckets.size > 1000) {
        sweepExpired(currentMs);
      }

      const redisKey = rateLimitCounterKey(rule.scope, rule.key);
      const existing = buckets.get(redisKey);
      if (!existing || existing.expiresAtMs <= currentMs) {
        buckets.set(redisKey, {
          count: 1,
          expiresAtMs: currentMs + windowSeconds * 1000,
        });
        return {
          allowed: 1 <= limit,
          limit,
          remaining: Math.max(0, limit - 1),
          resetSeconds: windowSeconds,
        };
      }

      const nextCount = existing.count + 1;
      buckets.set(redisKey, {
        count: nextCount,
        expiresAtMs: existing.expiresAtMs,
      });

      const resetSeconds = Math.max(1, Math.ceil((existing.expiresAtMs - currentMs) / 1000));
      return {
        allowed: nextCount <= limit,
        limit,
        remaining: Math.max(0, limit - nextCount),
        resetSeconds,
      };
    },

    async ping() {
      return true;
    },
  };
}
