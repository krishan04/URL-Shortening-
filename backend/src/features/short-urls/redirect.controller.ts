import type { Request, Response } from "express";
import type { UrlService } from "./urls.types.js";
import type { ClickTracker } from "./click-tracker.js";
import { NotFoundError } from "../../shared/errors/app-error.js";

export interface RedirectController {
  redirect: (req: Request, res: Response, next: (err?: unknown) => void) => void;
}

export function createRedirectController(
  service: UrlService & { resolveForRedirect: (shortCode: string) => Promise<{ originalUrl: string; shortUrlId: bigint } | null> },
  clickTracker: ClickTracker
): RedirectController {
  return {
    redirect(req, res, next) {
      const { shortCode } = req.params as { shortCode?: string };

      service
        .resolveForRedirect(shortCode ?? "")
        .then((result) => {
          if (result === null) {
            next(NotFoundError("Short code not found"));
            return;
          }
          // Fire and forget click tracking
          try {
            clickTracker.enqueue(result.shortUrlId);
          } catch {
            // ignore
          }
          res.setHeader("Cache-Control", "no-store");
          res.status(302).location(result.originalUrl).end();
        })
        .catch((err) => {
          const e = err as { name?: string; code?: string };
          if (e?.name === "AppError" && e?.code === "INVALID_SHORT_CODE") {
            next(NotFoundError("Short code not found"));
            return;
          }
          next(err);
        });
    },
  };
}
