import { Router } from "express";
import { createRedirectController } from "./redirect.controller.js";
import type { UrlService } from "./urls.types.js";
import type { ClickTracker } from "./click-tracker.js";

export function createRedirectRouter(
  service: UrlService & { resolveForRedirect: (shortCode: string) => Promise<{ originalUrl: string; shortUrlId: bigint } | null> },
  clickTracker: ClickTracker
) {
  const controller = createRedirectController(service, clickTracker);
  const router = Router();

  router.get("/:shortCode", controller.redirect);

  return router;
}
