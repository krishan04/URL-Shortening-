import type { OAuthProvider, PublicUser } from "./types.js";
import type { UpstashRedisConfig } from "./redis-cache.js";

export const OAUTH_STATE_TTL_SECONDS = 600;
export const OAUTH_CODE_TTL_SECONDS = 60;
export const AUTH_RATE_LIMIT_WINDOW_SECONDS = 900;

export interface OAuthStatePayload {
  provider: OAuthProvider;
  codeVerifier: string;
  nonce: string;
  redirectTo: string;
}

export interface OAuthExchangePayload {
  user: PublicUser;
  accessToken: string;
  expiresInSeconds: number;
  refreshToken: string;
}

export interface AuthCache {
  setOAuthState(state: string, payload: OAuthStatePayload, ttlSeconds?: number): Promise<void>;
  consumeOAuthState(state: string): Promise<OAuthStatePayload | null>;
  setOAuthCode(code: string, payload: OAuthExchangePayload, ttlSeconds?: number): Promise<void>;
  consumeOAuthCode(code: string): Promise<OAuthExchangePayload | null>;
  revokeJti(jti: string, ttlSeconds: number): Promise<void>;
  isJtiRevoked(jti: string): Promise<boolean>;
  incrementRateLimit(scope: string, key: string, windowSeconds?: number): Promise<number>;
  ping(): Promise<boolean>;
}

export interface UpstashAuthCacheOptions {
  fetchFn?: typeof fetch;
  now?: () => number;
  logger?: Pick<Console, "warn">;
}

export function authStateKey(state: string): string {
  return `oauth:state:${state}`;
}

export function authCodeKey(code: string): string {
  return `oauth:code:${code}`;
}

export function revokedJtiKey(jti: string): string {
  return `auth:revoked:${jti}`;
}

export function rateLimitKey(scope: string, key: string): string {
  return `ratelimit:auth:${scope}:${key}`;
}

export function createUpstashAuthCache(
  config: UpstashRedisConfig,
  options: UpstashAuthCacheOptions = {}
): AuthCache {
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
        logger.warn(`upstash_auth_http_error status=${response.status}`);
        return null;
      }

      const body = (await response.json()) as { result?: T; error?: string };
      if (body.error) {
        logger.warn(`upstash_auth_command_error message=${body.error}`);
        return null;
      }

      return body.result ?? null;
    } catch (err) {
      logger.warn(
        `upstash_auth_network_error message=${err instanceof Error ? err.message : "unknown"}`
      );
      return null;
    }
  }

  return {
    async setOAuthState(state, payload, ttlSeconds = OAUTH_STATE_TTL_SECONDS) {
      await executeCommand([
        "SET",
        authStateKey(state),
        JSON.stringify(payload),
        "EX",
        ttlSeconds,
      ]);
    },

    async consumeOAuthState(state) {
      const key = authStateKey(state);
      const raw = await executeCommand<string | null>(["GET", key]);
      if (!raw) {
        return null;
      }
      await executeCommand(["DEL", key]);
      try {
        return JSON.parse(raw) as OAuthStatePayload;
      } catch {
        return null;
      }
    },

    async setOAuthCode(code, payload, ttlSeconds = OAUTH_CODE_TTL_SECONDS) {
      await executeCommand([
        "SET",
        authCodeKey(code),
        JSON.stringify(payload),
        "EX",
        ttlSeconds,
      ]);
    },

    async consumeOAuthCode(code) {
      const key = authCodeKey(code);
      const raw = await executeCommand<string | null>(["GET", key]);
      if (!raw) {
        return null;
      }
      await executeCommand(["DEL", key]);
      try {
        return JSON.parse(raw) as OAuthExchangePayload;
      } catch {
        return null;
      }
    },

    async revokeJti(jti, ttlSeconds) {
      if (ttlSeconds <= 0) {
        return;
      }
      await executeCommand(["SET", revokedJtiKey(jti), "1", "EX", Math.ceil(ttlSeconds)]);
    },

    async isJtiRevoked(jti) {
      const raw = await executeCommand<string | null>(["GET", revokedJtiKey(jti)]);
      return raw === "1";
    },

    async incrementRateLimit(scope, key, windowSeconds = AUTH_RATE_LIMIT_WINDOW_SECONDS) {
      const redisKey = rateLimitKey(scope, key);
      const count = await executeCommand<number>(["INCR", redisKey]);
      if (count === 1) {
        await executeCommand(["EXPIRE", redisKey, windowSeconds]);
      }
      return typeof count === "number" ? count : 0;
    },

    async ping() {
      const res = await executeCommand<string>(["PING"]);
      return res === "PONG";
    },
  };
}

export function createInMemoryAuthCache(now: () => number = Date.now): AuthCache {
  const entries = new Map<string, { value: string; expiresAtMs: number }>();

  function getActive(key: string): string | null {
    const entry = entries.get(key);
    if (!entry) {
      return null;
    }
    if (entry.expiresAtMs <= now()) {
      entries.delete(key);
      return null;
    }
    return entry.value;
  }

  return {
    async setOAuthState(state, payload, ttlSeconds = OAUTH_STATE_TTL_SECONDS) {
      entries.set(authStateKey(state), {
        value: JSON.stringify(payload),
        expiresAtMs: now() + ttlSeconds * 1000,
      });
    },

    async consumeOAuthState(state) {
      const key = authStateKey(state);
      const raw = getActive(key);
      if (!raw) {
        return null;
      }
      entries.delete(key);
      return JSON.parse(raw) as OAuthStatePayload;
    },

    async setOAuthCode(code, payload, ttlSeconds = OAUTH_CODE_TTL_SECONDS) {
      entries.set(authCodeKey(code), {
        value: JSON.stringify(payload),
        expiresAtMs: now() + ttlSeconds * 1000,
      });
    },

    async consumeOAuthCode(code) {
      const key = authCodeKey(code);
      const raw = getActive(key);
      if (!raw) {
        return null;
      }
      entries.delete(key);
      return JSON.parse(raw) as OAuthExchangePayload;
    },

    async revokeJti(jti, ttlSeconds) {
      if (ttlSeconds <= 0) {
        return;
      }
      entries.set(revokedJtiKey(jti), {
        value: "1",
        expiresAtMs: now() + ttlSeconds * 1000,
      });
    },

    async isJtiRevoked(jti) {
      return getActive(revokedJtiKey(jti)) === "1";
    },

    async incrementRateLimit(scope, key, windowSeconds = AUTH_RATE_LIMIT_WINDOW_SECONDS) {
      const redisKey = rateLimitKey(scope, key);
      const existing = getActive(redisKey);
      if (!existing) {
        entries.set(redisKey, {
          value: "1",
          expiresAtMs: now() + windowSeconds * 1000,
        });
        return 1;
      }
      const nextCount = Number(existing) + 1;
      const prev = entries.get(redisKey)!;
      entries.set(redisKey, {
        value: String(nextCount),
        expiresAtMs: prev.expiresAtMs,
      });
      return nextCount;
    },

    async ping() {
      return true;
    },
  };
}
