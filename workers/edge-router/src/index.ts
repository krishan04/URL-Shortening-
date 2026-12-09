import { createEdgeRouterApp } from "./app.js";

export interface EdgeRouterEnv {
  URL_SERVICE: Fetcher;
  ANALYTICS_SERVICE: Fetcher;
  REDIRECT_SERVICE: Fetcher;
}

export default {
  async fetch(request: Request, env: EdgeRouterEnv, ctx: ExecutionContext): Promise<Response> {
    const app = createEdgeRouterApp({
      urlService: env.URL_SERVICE,
      analyticsService: env.ANALYTICS_SERVICE,
      redirectService: env.REDIRECT_SERVICE,
    });
    return app.fetch(request, env, ctx);
  },
};
