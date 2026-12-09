import { WorkerEntrypoint } from "cloudflare:workers";
import {
  UnauthorizedError,
  createD1AuthRepository,
  createInMemoryAuthCache,
  createUpstashAuthCache,
  verifyBearerToken,
  type ActorContext,
} from "@url-shortener/shared";
import { createAuthApp } from "./app.js";
import { createGoogleOidcClient } from "./google-oidc.js";

export interface AuthServiceEnv {
  DB: D1Database;
  EDGE_ROUTER: Fetcher;
  AUTH_SECRET?: string;
  INTERNAL_GATEWAY_SECRET?: string;
  AUTH_BASE_URL?: string;
  FRONTEND_ORIGIN?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
}

const localFallbackCache = createInMemoryAuthCache();
const googleOidc = createGoogleOidcClient();

export default class AuthService extends WorkerEntrypoint<AuthServiceEnv> {
  private getCache() {
    return this.env.UPSTASH_REDIS_REST_URL && this.env.UPSTASH_REDIS_REST_TOKEN
      ? createUpstashAuthCache({
          restUrl: this.env.UPSTASH_REDIS_REST_URL,
          restToken: this.env.UPSTASH_REDIS_REST_TOKEN,
        })
      : localFallbackCache;
  }

  override async fetch(request: Request): Promise<Response> {
    const app = createAuthApp({
      repository: createD1AuthRepository(this.env.DB),
      cache: this.getCache(),
      googleOidc,
      downstream: this.env.EDGE_ROUTER,
      authSecret: this.env.AUTH_SECRET ?? "",
      internalGatewaySecret: this.env.INTERNAL_GATEWAY_SECRET,
      authBaseUrl: this.env.AUTH_BASE_URL ?? new URL(request.url).origin,
      frontendOrigin: this.env.FRONTEND_ORIGIN,
      googleClientId: this.env.GOOGLE_CLIENT_ID,
      googleClientSecret: this.env.GOOGLE_CLIENT_SECRET,
    });

    return app.fetch(request, this.env, this.ctx);
  }

  async authenticate(authHeader: string | null): Promise<ActorContext> {
    const secret = this.env.AUTH_SECRET ?? "";
    const cache = this.getCache();
    const repo = createD1AuthRepository(this.env.DB);
    const actor = await verifyBearerToken(authHeader, secret, Date.now, {
      isRevoked: (jti) => cache.isJtiRevoked(jti),
    });

    const user = await repo.findUserById(actor.ownerId);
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
}
