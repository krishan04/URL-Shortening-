/**
 * Domain error with an explicit HTTP status and machine-readable code.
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

export const UnauthorizedError = (message = "Authentication required"): AppError =>
  new AppError("UNAUTHORIZED", message, 401);

export const ForbiddenError = (message = "Forbidden"): AppError =>
  new AppError("FORBIDDEN", message, 403);

export const ConflictError = (message: string, code = "CONFLICT"): AppError =>
  new AppError(code, message, 409);

export const TooManyRequestsError = (message = "Too many requests"): AppError =>
  new AppError("TOO_MANY_REQUESTS", message, 429);

export const ServiceUnavailableError = (message: string, code = "SERVICE_UNAVAILABLE"): AppError =>
  new AppError(code, message, 503);
