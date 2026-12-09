import type { Request, Response } from "express";
import type { UrlService } from "./urls.types.js";
import { parseUpdateExpirationRequest } from "./urls.validation.js";
import { NotFoundError, ValidationError } from "../../shared/errors/app-error.js";
import type { AuthenticatedRequest } from "../../shared/middleware/auth.js";

export interface UrlController {
  createShortUrl: (req: Request, res: Response, next: (err?: unknown) => void) => void;
  getUrlMetadata: (req: Request, res: Response, next: (err?: unknown) => void) => void;
  disableUrl: (req: Request, res: Response, next: (err?: unknown) => void) => void;
  enableUrl: (req: Request, res: Response, next: (err?: unknown) => void) => void;
  softDeleteUrl: (req: Request, res: Response, next: (err?: unknown) => void) => void;
  updateExpiration: (req: Request, res: Response, next: (err?: unknown) => void) => void;
}

/**
 * Build a controller bound to a service and the configured base URL.
 *
 * The service and base URL are captured in a closure rather than read from
 * `req.app.locals`, so the controller works identically under supertest and
 * under a running server.
 */
export function createUrlController(service: UrlService, shortUrlBase: string): UrlController {
  const getActor = (req: Request) => {
    const authReq = req as AuthenticatedRequest;
    if (authReq.user && authReq.user.id) {
      return { ownerId: authReq.user.id };
    }
    return { ownerId: null };
  };

  return {
    createShortUrl(req, res, next) {
      const body = req.body as { longUrl?: string; expiresAt?: string };
      const longUrl = body.longUrl ?? "";
      const expiresAt = body.expiresAt;

      service
        .createUrl(longUrl, expiresAt, { shortUrlBase })
        .then((data) => {
          res.status(201).json({ success: true, data });
        })
        .catch(next);
    },

    getUrlMetadata(req, res, next) {
      const { shortCode } = req.params as { shortCode?: string };

      service
        .getMetadata(shortCode ?? "")
        .then((data) => {
          if (data === null) {
            next(NotFoundError("Short code not found"));
            return;
          }
          res.status(200).json({ success: true, data });
        })
        .catch(next);
    },

    disableUrl(req, res, next) {
      const { shortCode } = req.params as { shortCode?: string };
      const actor = getActor(req);
      service
        .disableUrl(shortCode ?? "", actor)
        .then((data) => {
          if (data === null) {
            next(NotFoundError("Short code not found"));
            return;
          }
          res.status(200).json({ success: true, data });
        })
        .catch(next);
    },

    enableUrl(req, res, next) {
      const { shortCode } = req.params as { shortCode?: string };
      const actor = getActor(req);
      service
        .enableUrl(shortCode ?? "", actor)
        .then((data) => {
          if (data === null) {
            next(NotFoundError("Short code not found"));
            return;
          }
          res.status(200).json({ success: true, data });
        })
        .catch(next);
    },

    softDeleteUrl(req, res, next) {
      const { shortCode } = req.params as { shortCode?: string };
      const actor = getActor(req);
      service
        .softDeleteUrl(shortCode ?? "", actor)
        .then((result) => {
          if (!result) {
            next(NotFoundError("Short code not found"));
            return;
          }
          res.status(200).json({ success: true, data: { deleted: true } });
        })
        .catch(next);
    },

    updateExpiration(req, res, next) {
      const { shortCode } = req.params as { shortCode?: string };
      const actor = getActor(req);
      const parsedBody = parseUpdateExpirationRequest(req.body);
      if (!parsedBody.success) {
        const details = parsedBody.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; ");
        next(ValidationError(details, "INVALID_EXPIRATION_REQUEST"));
        return;
      }

      service
        .updateExpiration(shortCode ?? "", parsedBody.data.expiresAt, actor)
        .then((data) => {
          if (data === null) {
            next(NotFoundError("Short code not found"));
            return;
          }
          res.status(200).json({ success: true, data });
        })
        .catch(next);
    },
  };
}
