import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  ACTOR_ID_HEADER,
  GATEWAY_SECRET_HEADER,
  createInMemoryAuthCache,
  type CreatePasswordUserInput,
  type CreateRefreshTokenInput,
  type D1AuthRepository,
  type OAuthAccountRecord,
  type OAuthProvider,
  type RefreshTokenRecord,
  type UpsertGoogleUserInput,
  type UserRecord,
} from "@url-shortener/shared";
import { createAuthApp } from "../src/app.js";
import type { GoogleOidcClient } from "../src/google-oidc.js";

function createInMemoryAuthRepo(nowIso: () => string): D1AuthRepository {
  const users = new Map<string, UserRecord>();
  const oauths = new Map<string, OAuthAccountRecord>();
  const refreshTokens = new Map<string, RefreshTokenRecord>();

  return {
    async findUserById(id) {
      return users.get(id) ?? null;
    },
    async findUserByUsernameOrEmail(identifier) {
      const target = identifier.trim().toLowerCase();
      for (const user of users.values()) {
        if (
          user.username?.toLowerCase() === target ||
          user.email?.toLowerCase() === target
        ) {
          return user;
        }
      }
      return null;
    },
    async createPasswordUser(input: CreatePasswordUserInput) {
      const ts = nowIso();
      const user: UserRecord = {
        id: input.id,
        username: input.username,
        email: input.email,
        emailVerified: false,
        passwordHash: input.passwordHash,
        displayName: input.displayName,
        avatarUrl: null,
        status: "ACTIVE",
        tokenVersion: 1,
        createdAt: ts,
        updatedAt: ts,
      };
      users.set(user.id, user);
      return user;
    },
    async listUserOAuthProviders(userId) {
      const providers: OAuthProvider[] = [];
      for (const acc of oauths.values()) {
        if (acc.userId === userId && !providers.includes(acc.provider)) {
          providers.push(acc.provider);
        }
      }
      return providers;
    },
    async upsertGoogleUser(input: UpsertGoogleUserInput) {
      const key = `google:${input.providerUserId}`;
      const existing = oauths.get(key);
      if (existing) {
        return users.get(existing.userId)!;
      }

      if (input.email && input.emailVerified) {
        for (const u of users.values()) {
          if (u.email?.toLowerCase() === input.email.toLowerCase()) {
            oauths.set(key, {
              id: input.oauthAccountId,
              userId: u.id,
              provider: "google",
              providerUserId: input.providerUserId,
              providerEmail: input.email.toLowerCase(),
              createdAt: nowIso(),
            });
            return u;
          }
        }
      }

      const ts = nowIso();
      const created: UserRecord = {
        id: input.newUserId,
        username: null,
        email: input.email ? input.email.toLowerCase() : null,
        emailVerified: input.emailVerified,
        passwordHash: null,
        displayName: input.displayName,
        avatarUrl: input.avatarUrl,
        status: "ACTIVE",
        tokenVersion: 1,
        createdAt: ts,
        updatedAt: ts,
      };
      users.set(created.id, created);
      oauths.set(key, {
        id: input.oauthAccountId,
        userId: created.id,
        provider: "google",
        providerUserId: input.providerUserId,
        providerEmail: created.email,
        createdAt: ts,
      });
      return created;
    },
    async createRefreshToken(input: CreateRefreshTokenInput) {
      const rec: RefreshTokenRecord = {
        ...input,
        revokedAt: null,
        createdAt: nowIso(),
      };
      refreshTokens.set(rec.tokenHash, rec);
      return rec;
    },
    async findRefreshTokenByHash(tokenHash) {
      return refreshTokens.get(tokenHash) ?? null;
    },
    async revokeRefreshTokenById(id) {
      for (const [hash, rec] of refreshTokens.entries()) {
        if (rec.id === id) {
          refreshTokens.set(hash, { ...rec, revokedAt: nowIso() });
        }
      }
    },
    async revokeAllRefreshTokensForUser(userId) {
      for (const [hash, rec] of refreshTokens.entries()) {
        if (rec.userId === userId) {
          refreshTokens.set(hash, { ...rec, revokedAt: nowIso() });
        }
      }
    },
  };
}

describe("auth-service Hono app", () => {
  const secret = "test-auth-service-secret";
  let fixedNow: number;
  let repo: D1AuthRepository;
  let cache: ReturnType<typeof createInMemoryAuthCache>;
  let googleOidc: GoogleOidcClient;
  let app: ReturnType<typeof createAuthApp>;

  beforeEach(() => {
    fixedNow = Date.parse("2026-12-08T12:00:00.000Z");
    repo = createInMemoryAuthRepo(() => new Date(fixedNow).toISOString());
    cache = createInMemoryAuthCache(() => fixedNow);
    googleOidc = {
      buildAuthorizationUrl: ({ state, nonce, codeChallenge }) =>
        `https://accounts.google.com/o/oauth2/v2/auth?state=${state}&nonce=${nonce}&code_challenge=${codeChallenge}`,
      exchangeCode: async () => ({ idToken: "mock-id-token" }),
      verifyIdToken: async ({ expectedNonce }) => ({
        iss: "https://accounts.google.com",
        aud: "google-client-id",
        sub: "google-sub-123",
        nonce: expectedNonce,
        email: "alice@gmail.com",
        email_verified: true,
        name: "Alice Example",
        picture: "https://example.com/avatar.png",
        exp: Math.floor(fixedNow / 1000) + 3600,
      }),
    };

    app = createAuthApp({
      repository: repo,
      cache,
      googleOidc,
      authSecret: secret,
      authBaseUrl: "http://localhost:8787",
      frontendOrigin: "http://localhost:5173",
      googleClientId: "google-client-id",
      googleClientSecret: "google-client-secret",
      now: () => fixedNow,
    });
  });

  it("registers, logs in, rotates refresh token, and revokes access token on logout", async () => {
    const regRes = await app.request("/api/v1/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "alice",
        password: "strong-password-123",
        email: "alice@example.com",
      }),
    });
    expect(regRes.status).toBe(201);
    const regJson = (await regRes.json()) as {
      success: boolean;
      data: { accessToken: string; user: { username: string; providers: string[] } };
    };
    expect(regJson.success).toBe(true);
    expect(regJson.data.user.username).toBe("alice");
    expect(regJson.data.user.providers).toEqual(["password"]);

    const setCookie = regRes.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toContain("us_refresh=");
    expect(setCookie).toContain("HttpOnly");

    // Duplicate registration returns 409
    const dupRes = await app.request("/api/v1/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "ALICE",
        password: "strong-password-123",
      }),
    });
    expect(dupRes.status).toBe(409);

    // Login with username or email
    const loginRes = await app.request("/api/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        identifier: "alice@example.com",
        password: "strong-password-123",
      }),
    });
    expect(loginRes.status).toBe(200);
    const loginJson = (await loginRes.json()) as {
      data: { accessToken: string };
    };
    const loginCookie = (loginRes.headers.get("Set-Cookie") ?? "").split(";")[0]!;

    // /me succeeds
    const meRes = await app.request("/api/v1/auth/me", {
      headers: { Authorization: `Bearer ${loginJson.data.accessToken}` },
    });
    expect(meRes.status).toBe(200);

    // Refresh rotates cookie and issues new access token
    const refreshRes = await app.request("/api/v1/auth/refresh", {
      method: "POST",
      headers: { Cookie: loginCookie },
    });
    expect(refreshRes.status).toBe(200);

    // Replaying old refresh token fails
    const replayRes = await app.request("/api/v1/auth/refresh", {
      method: "POST",
      headers: { Cookie: loginCookie },
    });
    expect(replayRes.status).toBe(401);

    // Logout revokes access token jti
    const logoutRes = await app.request("/api/v1/auth/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${loginJson.data.accessToken}` },
    });
    expect(logoutRes.status).toBe(200);

    const meAfterLogout = await app.request("/api/v1/auth/me", {
      headers: { Authorization: `Bearer ${loginJson.data.accessToken}` },
    });
    expect(meAfterLogout.status).toBe(401);
  });

  it("completes Google OAuth2 PKCE flow and exchanges one-time code for session", async () => {
    const startRes = await app.request("/api/v1/auth/google/start", {
      redirect: "manual",
    });
    expect(startRes.status).toBe(302);
    const location = startRes.headers.get("Location")!;
    const state = new URL(location).searchParams.get("state")!;
    expect(state.length).toBeGreaterThan(10);

    const cbRes = await app.request(
      `/api/v1/auth/google/callback?code=google-auth-code&state=${encodeURIComponent(state)}`,
      { redirect: "manual" }
    );
    expect(cbRes.status).toBe(302);
    const cbLoc = new URL(cbRes.headers.get("Location")!);
    const oauthCode = cbLoc.searchParams.get("oauth_code")!;
    expect(oauthCode.length).toBeGreaterThan(10);

    const exchangeRes = await app.request("/api/v1/auth/google/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: oauthCode }),
    });
    expect(exchangeRes.status).toBe(200);
    const exchangeJson = (await exchangeRes.json()) as {
      data: { user: { email: string; providers: string[] }; accessToken: string };
    };
    expect(exchangeJson.data.user.email).toBe("alice@gmail.com");
    expect(exchangeJson.data.user.providers).toContain("google");

    // One-time code cannot be reused
    const replayExchange = await app.request("/api/v1/auth/google/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: oauthCode }),
    });
    expect(replayExchange.status).toBe(401);
  });

  it("gates protected downstream routes, strips spoofed actor headers, and passes public routes", async () => {
    const gatewaySecret = "test-gw-secret";
    const downstreamFetch = vi.fn(async (req: Request) => {
      const url = new URL(req.url);
      if (url.pathname === "/health/services") {
        return Response.json({
          success: true,
          data: {
            status: "ok",
            services: {
              "url-service": "ok",
              "analytics-service": "ok",
              "redirect-service": "ok",
            },
          },
        });
      }
      return Response.json({
        path: url.pathname,
        actorId: req.headers.get(ACTOR_ID_HEADER),
        gatewaySecret: req.headers.get(GATEWAY_SECRET_HEADER),
      });
    });

    const gatewayApp = createAuthApp({
      repository: repo,
      cache,
      googleOidc,
      downstream: { fetch: downstreamFetch },
      authSecret: secret,
      internalGatewaySecret: gatewaySecret,
      authBaseUrl: "http://localhost:8787",
      frontendOrigin: "http://localhost:5173",
      now: () => fixedNow,
    });

    // Unauthenticated protected route is blocked before downstream is touched
    const unauthUrl = await gatewayApp.request("/api/v1/urls", { method: "POST" });
    expect(unauthUrl.status).toBe(401);
    expect(downstreamFetch).not.toHaveBeenCalled();

    // Public redirect strips spoofed x-actor-id and forwards
    const pubRedirect = await gatewayApp.request("/q0U", {
      headers: { [ACTOR_ID_HEADER]: "spoofed-id", [GATEWAY_SECRET_HEADER]: "bad" },
    });
    expect(pubRedirect.status).toBe(200);
    expect(await pubRedirect.json()).toEqual({
      path: "/q0U",
      actorId: null,
      gatewaySecret: null,
    });

    // Public availability check passes without auth
    const pubAvail = await gatewayApp.request("/api/v1/urls/launch-26/availability");
    expect(pubAvail.status).toBe(200);

    // Register user and call protected route with JWT -> injects verified actor headers
    const regRes = await gatewayApp.request("/api/v1/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "gateway_user", password: "strong-password-123" }),
    });
    const regJson = (await regRes.json()) as {
      data: { accessToken: string; user: { id: string } };
    };

    const authedCreate = await gatewayApp.request("/api/v1/urls", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${regJson.data.accessToken}`,
        [ACTOR_ID_HEADER]: "attacker-spoof",
      },
    });
    expect(authedCreate.status).toBe(200);
    expect(await authedCreate.json()).toEqual({
      path: "/api/v1/urls",
      actorId: regJson.data.user.id,
      gatewaySecret,
    });

    // /health/services merges auth-service with downstream services
    const svcHealth = await gatewayApp.request("/health/services");
    expect(svcHealth.status).toBe(200);
    expect(await svcHealth.json()).toMatchObject({
      success: true,
      data: {
        status: "ok",
        services: {
          "auth-service": "ok",
          "url-service": "ok",
          "analytics-service": "ok",
          "redirect-service": "ok",
        },
      },
    });
  });
});
