import express from "express";
import cors from "cors";
import { loadEnvironment } from "./config/env.js";
import { healthRouter } from "./features/health/health.routes.js";
import { errorHandler } from "./shared/middleware/error-handler.js";
import { notFoundHandler } from "./shared/middleware/not-found.js";
import { requestLogger } from "./shared/middleware/request-logger.js";

export function createApp() {
  const env = loadEnvironment();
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

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
