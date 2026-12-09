import {
  createD1ShortUrlRepository,
  createNoopUrlCache,
  createUpstashUrlCache,
  type AllocatedId,
} from "@url-shortener/shared";
import { createUrlApp } from "./app.js";

export interface IdGeneratorBinding {
  allocateId(): Promise<AllocatedId>;
}

export interface UrlServiceEnv {
  DB: D1Database;
  ID_GENERATOR: IdGeneratorBinding;
  SHORT_URL_BASE: string;
  INTERNAL_GATEWAY_SECRET?: string;
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
}

export default {
  async fetch(request: Request, env: UrlServiceEnv, ctx: ExecutionContext): Promise<Response> {
    const cache =
      env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN
        ? createUpstashUrlCache({
            restUrl: env.UPSTASH_REDIS_REST_URL,
            restToken: env.UPSTASH_REDIS_REST_TOKEN,
          })
        : createNoopUrlCache();

    const app = createUrlApp({
      repository: createD1ShortUrlRepository(env.DB),
      idAllocator: env.ID_GENERATOR,
      cache,
      checkDbReady: async () => {
        await env.DB.prepare("SELECT 1").first();
        return true;
      },
      shortUrlBase: env.SHORT_URL_BASE,
      internalGatewaySecret: env.INTERNAL_GATEWAY_SECRET ?? "",
    });

    return app.fetch(request, env, ctx);
  },
};
