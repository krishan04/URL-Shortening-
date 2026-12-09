import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import {
  AppError,
  ConflictError,
  ServiceUnavailableError,
  TooManyRequestsError,
  UnauthorizedError,
  ValidationError,
  buildForwardedActorHeaders,
  generateOpaqueToken,
  hashPassword,
  parseGoogleExchangeRequest,
  parseLoginRequest,
  parseRegisterRequest,
  sha256Base64Url,
  signBearerToken,
  stripUntrustedActorHeaders,
  toPublicUser,
  verifyBearerToken,
  verifyPassword,
  type ActorContext,
  type AuthCache,
  type AuthSessionData,
  type D1AuthRepository,
  type PublicUser,
  type UserRecord,
} from "@url-shortener/shared";
import type { GoogleOidcClient } from "./google-oidc.js";

export const ACCESS_TOKEN_TTL_SECONDS = 900; // 15 minutes
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const REFRESH_COOKIE_NAME = "us_refresh";
const MAX_AUTH_ATTEMPTS_PER_WINDOW = 15;

export interface DownstreamBinding {
  fetch(request: Request): Promise<Response>;
}

export interface AuthServiceDeps {
  repository: D1AuthRepository;
  cache: AuthCache;
  googleOidc: GoogleOidcClient;
  downstream?: DownstreamBinding;
  authSecret: string;
  internalGatewaySecret?: string;
  authBaseUrl: string;
  frontendOrigin?: string;
  googleClientId?: string;
  googleClientSecret?: string;
  now?: () => number;
}

const PUBLIC_URL_METADATA_OR_AVAILABILITY = /^\/api\/v1\/urls\/[^/]+(\/availability)?$/;

export function isPublicGatewayRoute(method: string, pathname: string): boolean {
  if (method === "OPTIONS") {
    return true;
  }
  if (
    pathname === "/health" ||
    pathname === "/api/v1/health" ||
    pathname === "/api/v1/health/ready"
  ) {
    return true;
  }
  if (method === "GET" || method === "HEAD") {
    if (PUBLIC_URL_METADATA_OR_AVAILABILITY.test(pathname)) {
      return true;
    }
    if (pathname !== "/api" && !pathname.startsWith("/api/")) {
      return true;
    }
  }
  return false;
}

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }
  const cookies: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) {
      continue;
    }
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      cookies[key] = decodeURIComponent(val);
    }
  }
  return cookies;
}

function buildRefreshCookie(
  value: string,
  maxAgeSeconds: number,
  isHttps: boolean
): string {
  const parts = [
    `${REFRESH_COOKIE_NAME}=${encodeURIComponent(value)}`,
    "Path=/api/v1/auth",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function isUniqueConstraintError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return message.includes("UNIQUE constraint failed") || message.includes("SQLITE_CONSTRAINT");
}

async function parseJsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw ValidationError("Request body contains invalid JSON", "INVALID_JSON");
  }
}

function getClientKey(c: Context): string {
  return (
    c.req.header("CF-Connecting-IP") ||
    c.req.header("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "local"
  );
}

export function createAuthApp(deps: AuthServiceDeps): Hono {
  const now = deps.now ?? Date.now;
  const authBaseUrl = normalizeBaseUrl(deps.authBaseUrl);
  const frontendOrigin = deps.frontendOrigin ? normalizeBaseUrl(deps.frontendOrigin) : undefined;
  const isHttps = authBaseUrl.startsWith("https://");
  const app = new Hono();

  if (frontendOrigin) {
    app.use(
      "*",
      cors({
        origin: frontendOrigin,
        credentials: true,
      })
    );
  }

  function ensureAuthSecret(): string {
    if (!deps.authSecret || deps.authSecret.trim().length === 0) {
      throw ServiceUnavailableError("Authentication is not configured");
    }
    return deps.authSecret;
  }

  function ensureGoogleConfigured(): { clientId: string; clientSecret: string } {
    if (!deps.googleClientId || !deps.googleClientSecret) {
      throw ServiceUnavailableError("Google SSO is not configured", "GOOGLE_SSO_UNAVAILABLE");
    }
    return {
      clientId: deps.googleClientId,
      clientSecret: deps.googleClientSecret,
    };
  }

  async function authenticateActor(authHeader: string | undefined | null): Promise<ActorContext> {
    const secret = ensureAuthSecret();
    const actor = await verifyBearerToken(authHeader, secret, now, {
      isRevoked: (jti) => deps.cache.isJtiRevoked(jti),
    });

    const user = await deps.repository.findUserById(actor.ownerId);
    if (actor.tokenVersion !== undefined && !user) {
      throw UnauthorizedError("Account unavailable");
    }
    if (user) {
      if (user.status !== "ACTIVE") {
        throw UnauthorizedError("Account unavailable");
      }
      if (actor.tokenVersion !== undefined && actor.tokenVersion < user.tokenVersion) {
        throw UnauthorizedError("Token superseded");
      }
    }

    return actor;
  }

  async function issueSession(
    user: UserRecord,
    c: Context
  ): Promise<{ session: AuthSessionData; rawRefreshToken: string }> {
    const secret = ensureAuthSecret();
    const providers = await deps.repository.listUserOAuthProviders(user.id);
    const publicUser: PublicUser = toPublicUser(user, providers);

    const jti = crypto.randomUUID();
    const accessToken = await signBearerToken(
      {
        sub: user.id,
        jti,
        ver: user.tokenVersion,
        ...(user.username ? { username: user.username } : {}),
        ...(user.email ? { email: user.email } : {}),
        expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
      },
      secret,
      now
    );

    const rawRefreshToken = generateOpaqueToken(32);
    const tokenHash = await sha256Base64Url(rawRefreshToken);
    const expiresAt = new Date(now() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString();

    await deps.repository.createRefreshToken({
      id: crypto.randomUUID(),
      userId: user.id,
      tokenHash,
      expiresAt,
      userAgent: c.req.header("User-Agent") ?? null,
      ipCountry: c.req.header("CF-IPCountry") ?? null,
    });

    return {
      session: {
        user: publicUser,
        accessToken,
        expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
      },
      rawRefreshToken,
    };
  }

  function healthResponse(c: Context) {
    return c.json({
      success: true,
      data: {
        status: "ok",
        service: "auth-service",
        timestamp: new Date(now()).toISOString(),
      },
    });
  }

  app.get("/health", healthResponse);
  app.get("/api/v1/auth/health", healthResponse);

  app.get("/health/services", async (c) => {
    if (!deps.downstream) {
      return c.json({
        success: true,
        data: {
          status: "ok",
          services: { "auth-service": "ok" },
          timestamp: new Date(now()).toISOString(),
        },
      });
    }

    const downstreamRes = await deps.downstream.fetch(
      new Request("https://internal/health/services", { method: "GET" })
    );
    const payload = (await downstreamRes.json()) as {
      success: boolean;
      data?: {
        status?: string;
        services?: Record<string, string>;
        timestamp?: string;
      };
    };

    const downstreamServices = payload.data?.services ?? {};
    const allHealthy = downstreamRes.ok && Boolean(payload.success);

    return c.json(
      {
        success: allHealthy,
        data: {
          status: allHealthy ? "ok" : "degraded",
          services: {
            "auth-service": "ok",
            ...downstreamServices,
          },
          timestamp: new Date(now()).toISOString(),
        },
      },
      allHealthy ? 200 : 503
    );
  });

  app.get("/api/v1/auth/providers", (c) => {
    return c.json({
      success: true,
      data: {
        passwordEnabled: true,
        googleEnabled: Boolean(deps.googleClientId && deps.googleClientSecret),
      },
    });
  });

  app.post("/api/v1/auth/register", async (c) => {
    ensureAuthSecret();
    const attempts = await deps.cache.incrementRateLimit("register", getClientKey(c));
    if (attempts > MAX_AUTH_ATTEMPTS_PER_WINDOW) {
      throw TooManyRequestsError("Too many registration attempts; try again later");
    }

    const body = await parseJsonBody(c);
    const parsed = parseRegisterRequest(body);
    if (!parsed.success) {
      const details = parsed.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ");
      throw ValidationError(details, "INVALID_REGISTER_REQUEST");
    }

    const existingUsername = await deps.repository.findUserByUsernameOrEmail(parsed.data.username);
    if (existingUsername) {
      throw ConflictError("Username is already taken", "USERNAME_TAKEN");
    }

    if (parsed.data.email) {
      const existingEmail = await deps.repository.findUserByUsernameOrEmail(parsed.data.email);
      if (existingEmail) {
        throw ConflictError("Email is already registered", "EMAIL_TAKEN");
      }
    }

    const passwordHash = await hashPassword(parsed.data.password);
    let user: UserRecord;
    try {
      user = await deps.repository.createPasswordUser({
        id: crypto.randomUUID(),
        username: parsed.data.username,
        email: parsed.data.email ?? null,
        passwordHash,
        displayName: parsed.data.displayName ?? parsed.data.username,
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw ConflictError("Username or email is already registered", "ACCOUNT_EXISTS");
      }
      throw err;
    }

    const { session, rawRefreshToken } = await issueSession(user, c);
    c.header("Set-Cookie", buildRefreshCookie(rawRefreshToken, REFRESH_TOKEN_TTL_SECONDS, isHttps));
    return c.json({ success: true, data: session }, 201);
  });

  app.post("/api/v1/auth/login", async (c) => {
    ensureAuthSecret();
    const body = await parseJsonBody(c);
    const parsed = parseLoginRequest(body);
    if (!parsed.success) {
      const details = parsed.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ");
      throw ValidationError(details, "INVALID_LOGIN_REQUEST");
    }

    const rateKey = `${getClientKey(c)}:${parsed.data.identifier.toLowerCase()}`;
    const attempts = await deps.cache.incrementRateLimit("login", rateKey);
    if (attempts > MAX_AUTH_ATTEMPTS_PER_WINDOW) {
      throw TooManyRequestsError("Too many login attempts; try again later");
    }

    const user = await deps.repository.findUserByUsernameOrEmail(parsed.data.identifier);
    if (!user || !user.passwordHash || user.status !== "ACTIVE") {
      throw UnauthorizedError("Invalid username or password");
    }

    const passwordValid = await verifyPassword(parsed.data.password, user.passwordHash);
    if (!passwordValid) {
      throw UnauthorizedError("Invalid username or password");
    }

    const { session, rawRefreshToken } = await issueSession(user, c);
    c.header("Set-Cookie", buildRefreshCookie(rawRefreshToken, REFRESH_TOKEN_TTL_SECONDS, isHttps));
    return c.json({ success: true, data: session }, 200);
  });

  app.post("/api/v1/auth/refresh", async (c) => {
    ensureAuthSecret();
    const cookies = parseCookies(c.req.header("Cookie"));
    let rawToken = cookies[REFRESH_COOKIE_NAME];

    if (!rawToken) {
      try {
        const body = (await c.req.json()) as { refreshToken?: unknown };
        if (typeof body?.refreshToken === "string" && body.refreshToken.trim().length > 0) {
          rawToken = body.refreshToken.trim();
        }
      } catch {
        // Empty body is valid when relying on HttpOnly cookie
      }
    }

    if (!rawToken) {
      throw UnauthorizedError("Refresh token required");
    }

    const tokenHash = await sha256Base64Url(rawToken);
    const record = await deps.repository.findRefreshTokenByHash(tokenHash);
    if (!record || record.revokedAt !== null || Date.parse(record.expiresAt) <= now()) {
      throw UnauthorizedError("Invalid or expired refresh token");
    }

    await deps.repository.revokeRefreshTokenById(record.id);

    const user = await deps.repository.findUserById(record.userId);
    if (!user || user.status !== "ACTIVE") {
      throw UnauthorizedError("Account unavailable");
    }

    const { session, rawRefreshToken } = await issueSession(user, c);
    c.header("Set-Cookie", buildRefreshCookie(rawRefreshToken, REFRESH_TOKEN_TTL_SECONDS, isHttps));
    return c.json({ success: true, data: session }, 200);
  });

  app.post("/api/v1/auth/logout", async (c) => {
    const secret = deps.authSecret;
    const authHeader = c.req.header("Authorization");
    if (authHeader && secret) {
      try {
        const actor = await verifyBearerToken(authHeader, secret, now);
        if (actor.jti) {
          await deps.cache.revokeJti(actor.jti, ACCESS_TOKEN_TTL_SECONDS);
        }
      } catch {
        // Ignore invalid/expired access token on logout
      }
    }

    const cookies = parseCookies(c.req.header("Cookie"));
    const rawCookieToken = cookies[REFRESH_COOKIE_NAME];
    if (rawCookieToken) {
      const tokenHash = await sha256Base64Url(rawCookieToken);
      const record = await deps.repository.findRefreshTokenByHash(tokenHash);
      if (record) {
        await deps.repository.revokeRefreshTokenById(record.id);
      }
    }

    c.header("Set-Cookie", buildRefreshCookie("", 0, isHttps));
    return c.json({ success: true, data: { loggedOut: true } }, 200);
  });

  app.get("/api/v1/auth/me", async (c) => {
    const actor = await authenticateActor(c.req.header("Authorization"));
    const user = await deps.repository.findUserById(actor.ownerId);
    if (!user || user.status !== "ACTIVE") {
      throw UnauthorizedError("Account unavailable");
    }

    const providers = await deps.repository.listUserOAuthProviders(user.id);
    return c.json({
      success: true,
      data: {
        user: toPublicUser(user, providers),
      },
    });
  });

  app.get("/api/v1/auth/google/start", async (c) => {
    ensureAuthSecret();
    const { clientId } = ensureGoogleConfigured();

    const state = generateOpaqueToken(24);
    const nonce = generateOpaqueToken(24);
    const codeVerifier = generateOpaqueToken(32);
    const codeChallenge = await sha256Base64Url(codeVerifier);
    const redirectTo = frontendOrigin ?? authBaseUrl;

    await deps.cache.setOAuthState(state, {
      provider: "google",
      codeVerifier,
      nonce,
      redirectTo,
    });

    const authorizeUrl = deps.googleOidc.buildAuthorizationUrl({
      clientId,
      redirectUri: `${authBaseUrl}/api/v1/auth/google/callback`,
      state,
      nonce,
      codeChallenge,
    });

    return c.redirect(authorizeUrl, 302);
  });

  app.get("/api/v1/auth/google/callback", async (c) => {
    ensureAuthSecret();
    const { clientId, clientSecret } = ensureGoogleConfigured();

    const oauthError = c.req.query("error");
    if (oauthError) {
      const target = new URL(frontendOrigin ?? authBaseUrl);
      target.searchParams.set("oauth_error", oauthError);
      return c.redirect(target.toString(), 302);
    }

    const code = c.req.query("code");
    const state = c.req.query("state");
    if (!code || !state) {
      throw ValidationError("Missing OAuth code or state", "INVALID_OAUTH_CALLBACK");
    }

    const savedState = await deps.cache.consumeOAuthState(state);
    if (!savedState || savedState.provider !== "google") {
      throw UnauthorizedError("Invalid or expired OAuth state");
    }

    const { idToken } = await deps.googleOidc.exchangeCode({
      code,
      clientId,
      clientSecret,
      redirectUri: `${authBaseUrl}/api/v1/auth/google/callback`,
      codeVerifier: savedState.codeVerifier,
    });

    const claims = await deps.googleOidc.verifyIdToken({
      idToken,
      clientId,
      expectedNonce: savedState.nonce,
      nowMs: now(),
    });

    const user = await deps.repository.upsertGoogleUser({
      newUserId: crypto.randomUUID(),
      oauthAccountId: crypto.randomUUID(),
      providerUserId: claims.sub,
      email: claims.email ?? null,
      emailVerified: Boolean(claims.email_verified),
      displayName: claims.name ?? claims.email ?? null,
      avatarUrl: claims.picture ?? null,
    });

    if (user.status !== "ACTIVE") {
      throw UnauthorizedError("Account disabled");
    }

    const { session, rawRefreshToken } = await issueSession(user, c);
    const oneTimeCode = generateOpaqueToken(24);
    await deps.cache.setOAuthCode(oneTimeCode, {
      user: session.user,
      accessToken: session.accessToken,
      expiresInSeconds: session.expiresInSeconds,
      refreshToken: rawRefreshToken,
    });

    const target = new URL(savedState.redirectTo || frontendOrigin || authBaseUrl);
    target.searchParams.set("oauth_code", oneTimeCode);
    return c.redirect(target.toString(), 302);
  });

  app.post("/api/v1/auth/google/exchange", async (c) => {
    ensureAuthSecret();
    const body = await parseJsonBody(c);
    const parsed = parseGoogleExchangeRequest(body);
    if (!parsed.success) {
      throw ValidationError("Invalid OAuth exchange code", "INVALID_OAUTH_EXCHANGE");
    }

    const payload = await deps.cache.consumeOAuthCode(parsed.data.code);
    if (!payload) {
      throw UnauthorizedError("OAuth exchange code is invalid or expired");
    }

    c.header(
      "Set-Cookie",
      buildRefreshCookie(payload.refreshToken, REFRESH_TOKEN_TTL_SECONDS, isHttps)
    );

    const session: AuthSessionData = {
      user: payload.user,
      accessToken: payload.accessToken,
      expiresInSeconds: payload.expiresInSeconds,
    };
    return c.json({ success: true, data: session }, 200);
  });

  app.all("*", async (c) => {
    const { pathname } = new URL(c.req.url);

    if (pathname === "/api/v1/auth" || pathname.startsWith("/api/v1/auth/")) {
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

    if (!deps.downstream) {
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

    if (isPublicGatewayRoute(c.req.method, pathname)) {
      const sanitizedHeaders = stripUntrustedActorHeaders(c.req.raw.headers);
      return deps.downstream.fetch(new Request(c.req.raw, { headers: sanitizedHeaders }));
    }

    const actor = await authenticateActor(c.req.header("Authorization"));
    const gatewaySecret = deps.internalGatewaySecret;
    if (!gatewaySecret || gatewaySecret.trim().length === 0) {
      throw ServiceUnavailableError("Internal gateway secret is not configured");
    }

    const forwardedHeaders = buildForwardedActorHeaders(
      c.req.raw.headers,
      actor,
      gatewaySecret
    );
    return deps.downstream.fetch(new Request(c.req.raw, { headers: forwardedHeaders }));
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
        err.status as 400 | 401 | 403 | 404 | 409 | 429 | 500 | 503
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
