import { Router } from "express";
import { createUrlController } from "./urls.controller.js";
import type { UrlService } from "./urls.types.js";
import { requireAuth } from "../../shared/middleware/auth.js";

/**
 * Build the URL routes bound to a service and the configured base URL.
 *
 * The controller is created at route-registration time so the service and
 * base URL are fixed for the lifetime of the router.
 */
export function createUrlsRouter(service: UrlService, shortUrlBase: string) {
  const controller = createUrlController(service, shortUrlBase);
  const router = Router();

  router.post("/", controller.createShortUrl);
  router.get("/:shortCode", controller.getUrlMetadata);

  // Lifecycle management endpoints - protected by auth requirement
  router.patch("/:shortCode/disable", requireAuth, controller.disableUrl);
  router.patch("/:shortCode/enable", requireAuth, controller.enableUrl);
  router.delete("/:shortCode", requireAuth, controller.softDeleteUrl);
  router.patch("/:shortCode/expiration", requireAuth, controller.updateExpiration);

  return router;
}
