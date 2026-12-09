import type { PrismaClient, ShortUrl } from "@prisma/client";

import { encodeBase62 } from "../../lib/base62.js";
import type { CreateShortUrlInput } from "./short-url.types.js";

export interface ShortUrlRepository {
  create(input: CreateShortUrlInput): Promise<ShortUrl>;
  findByShortCode(shortCode: string): Promise<ShortUrl | null>;
  findByShortCodeForManagement(shortCode: string): Promise<ShortUrl | null>;
  disable(shortCode: string): Promise<ShortUrl | null>;
  enable(shortCode: string): Promise<ShortUrl | null>;
  softDelete(shortCode: string): Promise<boolean>;
  updateExpiration(shortCode: string, expiresAt: Date | null): Promise<ShortUrl | null>;
}

/**
 * Allocates the next value from the ShortUrl sequence, computes its Base62
 * code, and inserts a fully populated row in a single transaction.
 *
 * Why this is safe:
 * - The ID is read from the sequence BEFORE the row exists, so the INSERT can
 *   include the final shortCode. A record is never visible with a missing code.
 * - Codes are a pure function of a globally-unique sequence value, so a
 *   collision is impossible by construction. The @@unique constraint is a
 *   safety net, not the primary mechanism.
 * - If the transaction fails, nothing is written.
 */
export function createShortUrlRepository(prisma: PrismaClient): ShortUrlRepository & {
  findByShortCodeWithTracking?: (shortCode: string) => Promise<ShortUrl | null>;
  recordClick?: (shortUrlId: bigint) => Promise<void>;
} {
  return {
    async create(input: CreateShortUrlInput): Promise<ShortUrl> {
      return prisma.$transaction(async (tx) => {
        const [row] = await tx.$queryRawUnsafe<{ id: bigint }[]>(
          `SELECT nextval(pg_get_serial_sequence('"ShortUrl"', 'id')) AS id`
        );

        if (row === undefined || row.id === undefined) {
          throw new Error("Failed to allocate a ShortUrl identifier");
        }

        const shortCode = encodeBase62(row.id);

        try {
          return await tx.shortUrl.create({
            data: {
              id: row.id,
              shortCode,
              originalUrl: input.originalUrl,
              expiresAt: input.expiresAt ?? undefined,
              status: input.status ?? "ACTIVE",
            },
          });
        } catch (err) {
          if (isShortCodeUniqueViolation(err)) {
            throw new ShortCodeConflictError();
          }
          throw err;
        }
      });
    },

    async findByShortCode(shortCode: string): Promise<ShortUrl | null> {
      return prisma.shortUrl.findFirst({
        where: {
          shortCode,
          deletedAt: null,
        },
      });
    },

    async findByShortCodeForManagement(shortCode: string): Promise<ShortUrl | null> {
      return prisma.shortUrl.findFirst({
        where: {
          shortCode,
        },
      });
    },

    async findByShortCodeWithTracking(shortCode: string): Promise<ShortUrl | null> {
      return prisma.shortUrl.findFirst({
        where: {
          shortCode,
          deletedAt: null,
        },
      });
    },

    async disable(shortCode: string): Promise<ShortUrl | null> {
      const result = await prisma.shortUrl.updateMany({
        where: {
          shortCode,
          deletedAt: null,
        },
        data: {
          status: "DISABLED",
        },
      });
      if (result.count === 0) {
        return null;
      }
      return prisma.shortUrl.findFirst({ where: { shortCode } });
    },

    async enable(shortCode: string): Promise<ShortUrl | null> {
      const existing = await prisma.shortUrl.findFirst({ where: { shortCode } });
      if (!existing || existing.deletedAt !== null) {
        return null;
      }
      const result = await prisma.shortUrl.updateMany({
        where: {
          shortCode,
          deletedAt: null,
        },
        data: {
          status: "ACTIVE",
        },
      });
      if (result.count === 0) {
        return null;
      }
      return prisma.shortUrl.findFirst({ where: { shortCode } });
    },

    async softDelete(shortCode: string): Promise<boolean> {
      const result = await prisma.shortUrl.updateMany({
        where: {
          shortCode,
          deletedAt: null,
        },
        data: {
          deletedAt: new Date(),
        },
      });
      return result.count > 0;
    },

    async updateExpiration(shortCode: string, expiresAt: Date | null): Promise<ShortUrl | null> {
      const result = await prisma.shortUrl.updateMany({
        where: {
          shortCode,
          deletedAt: null,
        },
        data: {
          expiresAt,
        },
      });
      if (result.count === 0) {
        return null;
      }
      return prisma.shortUrl.findFirst({ where: { shortCode } });
    },

    async recordClick(shortUrlId: bigint): Promise<void> {
      await prisma.clickEvent.create({ data: { shortUrlId } });
    },
  };
}

export class ShortCodeConflictError extends Error {
  constructor() {
    super("A short code conflict occurred; retry the operation");
    this.name = "ShortCodeConflictError";
  }
}

/**
 * Returns true only when a Prisma P2002 (unique constraint) targets the
 * shortCode column. Other unique violations are not short-code conflicts.
 */
export function isShortCodeUniqueViolation(err: unknown): boolean {
  const known = err as { code?: string; meta?: { target?: unknown } };
  if (known?.code !== "P2002") {
    return false;
  }

  const target = known.meta?.target;
  if (Array.isArray(target)) {
    return target.includes("shortCode");
  }

  if (typeof target === "string") {
    return target.includes("shortCode");
  }

  return false;
}
