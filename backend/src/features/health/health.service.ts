import { prisma } from "../../database/prisma-client.js";

export interface HealthStatus {
  status: "ok";
  timestamp: string;
}

export function getHealthStatus(): HealthStatus {
  return {
    status: "ok",
    timestamp: new Date().toISOString(),
  };
}

export async function checkReadiness(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}
