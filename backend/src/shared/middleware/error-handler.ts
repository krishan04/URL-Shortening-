import type { ErrorRequestHandler } from "express";
import { AppError } from "../errors/app-error.js";

/**
 * Centralized error middleware.
 *
 * - `AppError` instances are rendered verbatim: their status and code come
 *   from the domain layer, so expected client errors (4xx) never leak
 *   infrastructure details.
 * - Malformed JSON is a 400 with `INVALID_JSON`.
 * - Oversized request bodies are a 400 with `REQUEST_TOO_LARGE` rather than an
 *   unexpected 500.
 * - Everything else is a 500 with `INTERNAL_SERVER_ERROR` and no stack trace,
 *   so database internals are never exposed.
 */
export const errorHandler: ErrorRequestHandler = (
  err: unknown,
  _req,
  res,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _next
): void => {
  if (res.headersSent) {
    return;
  }

  if (err instanceof AppError) {
    res.status(err.status).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
      },
    });
    return;
  }

  if (err instanceof SyntaxError && "status" in err && err.status === 400) {
    res.status(400).json({
      success: false,
      error: {
        code: "INVALID_JSON",
        message: "Request body contains invalid JSON",
      },
    });
    return;
  }

  // Express body-parser emits this for payloads over the configured limit.
  if (
    err instanceof Error &&
    "type" in err &&
    (err as { type?: string }).type === "entity.too.large"
  ) {
    res.status(400).json({
      success: false,
      error: {
        code: "REQUEST_TOO_LARGE",
        message: "Request body exceeds the allowed size",
      },
    });
    return;
  }

  res.status(500).json({
    success: false,
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "An unexpected error occurred",
    },
  });
};
