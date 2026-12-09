import type { Request, Response } from "express";
import { getHealthStatus, checkReadiness } from "./health.service.js";

export function getHealth(_req: Request, res: Response): void {
  res.status(200).json({
    success: true,
    data: getHealthStatus(),
  });
}

export async function getReadiness(
  _req: Request,
  res: Response,
  next: (err?: unknown) => void
): Promise<void> {
  try {
    const ready = await checkReadiness();
    if (ready) {
      res.status(200).json({
        success: true,
        data: { status: "ready" },
      });
      return;
    }
    res.status(503).json({
      success: false,
      error: {
        code: "SERVICE_UNAVAILABLE",
        message: "Database not ready",
      },
    });
  } catch (err) {
    next(err);
  }
}
