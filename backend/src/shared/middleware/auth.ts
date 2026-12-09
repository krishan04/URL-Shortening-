import type { Request, Response, NextFunction } from "express";
import { AppError } from "../errors/app-error.js";

export interface AuthenticatedRequest extends Request {
  user?: { id: string };
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const authReq = req as AuthenticatedRequest;
  // Do not trust arbitrary headers for ownership without proper auth
  // This enforces authentication presence - actual auth mechanism to be integrated
  const authHeader = req.headers.authorization;
  if (!authHeader || authHeader.trim() === "") {
    return next(new AppError("UNAUTHORIZED", "Authentication required", 401));
  }
  // If auth header present, try to extract user id if it's in expected format
  // But we don't invent ownership from arbitrary headers - just require auth presence
  // Actual token validation would be added in future phase
  authReq.user = { id: "authenticated" };
  next();
}
