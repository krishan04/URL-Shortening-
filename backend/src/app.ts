import express from "express";
import cors from "cors";
import type { PrismaClient } from "@prisma/client";
import { loadEnvironment } from "./config/env.js";
import { healthRouter } from "./features/health/health.routes.js";
import { createShortUrlRepository } from "./features/short-urls/short-url.repository.js";
import { createUrlService } from "./features/short-urls/urls.service.js";
import { createUrlsRouter } from "./features/short-urls/urls.routes.js";
import { createRedirectRouter } from "./features/short-urls/redirect.routes.js";
import { createClickTracker } from "./features/short-urls/click-tracker.js";
import { prisma } from "./database/prisma-client.js";
import { errorHandler } from "./shared/middleware/error-handler.js";
import { notFoundHandler } from "./shared/middleware/not-found.js";
import { requestLogger } from "./shared/middleware/request-logger.js";

export interface AppOptions {
  /** Prisma client used to build the URL service. Defaults to the shared singleton. */
  prisma?: PrismaClient;
  /** Override the environment loader, used by tests. */
  envSource?: NodeJS.ProcessEnv;
}

export function createApp(options: AppOptions = {}) {
  const env = loadEnvironment(options.envSource ?? process.env);
  const prismaClient = options.prisma ?? prisma;
  const repository = createShortUrlRepository(prismaClient);
  const service = createUrlService(repository);
  const clickTracker = createClickTracker(prismaClient);
  const app = express();

  app.disable("x-powered-by");

  app.use(
    cors({
      origin: env.FRONTEND_ORIGIN,
    })
  );

  app.use(express.json({ limit: "100kb" }));
  app.use(requestLogger);

  app.use("/api/v1", healthRouter);
  app.use("/api/v1/urls", createUrlsRouter(service, env.SHORT_URL_BASE));
  app.use("/", (req, res, next) => {
    // Don't intercept API routes
    if (req.path.startsWith("/api/")) return next();
    const redirectRouter = createRedirectRouter(service, clickTracker);
    return redirectRouter(req, res, next);
  });

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
