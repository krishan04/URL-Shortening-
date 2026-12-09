import {
  createD1ShortUrlRepository,
  createNoopUrlCache,
  createUpstashUrlCache,
  type ClickEventMessage,
} from "@url-shortener/shared";
import { createRedirectApp } from "./app.js";

export interface AnalyticsBinding {
  recordClick(event: ClickEventMessage): Promise<void>;
}

export interface RedirectServiceEnv {
  DB: D1Database;
  ANALYTICS_SERVICE: AnalyticsBinding;
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
}

export default {
  async fetch(request: Request, env: RedirectServiceEnv, ctx: ExecutionContext): Promise<Response> {
    const cache =
      env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN
        ? createUpstashUrlCache({
            restUrl: env.UPSTASH_REDIS_REST_URL,
            restToken: env.UPSTASH_REDIS_REST_TOKEN,
          })
        : createNoopUrlCache();

    const app = createRedirectApp({
      repository: createD1ShortUrlRepository(env.DB),
      cache,
      emitClick: (event) => env.ANALYTICS_SERVICE.recordClick(event),
      waitUntil: (promise) => ctx.waitUntil(promise),
    });

    return app.fetch(request, env, ctx);
  },
};
