/**
 * A domain error with an explicit HTTP status and machine-readable code.
 *
 * Expected client errors (4xx) are thrown by validation and lookup paths and
 * are rendered verbatim by the centralized error middleware. Infrastructure
 * failures (5xx) are never disguised as client errors.
 */
export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    options?: { cause?: unknown }
  ) {
    super(message, { cause: options?.cause });
    this.name = "AppError";
  }
}

export const NotFoundError = (message: string): AppError => new AppError("NOT_FOUND", message, 404);

export const ValidationError = (message: string, code = "VALIDATION_ERROR"): AppError =>
  new AppError(code, message, 400);

export const ServiceUnavailableError = (message: string, code = "SERVICE_UNAVAILABLE"): AppError =>
  new AppError(code, message, 503);
