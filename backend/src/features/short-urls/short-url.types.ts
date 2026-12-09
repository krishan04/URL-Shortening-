import type { ShortUrl } from "@prisma/client";

export interface CreateShortUrlInput {
  originalUrl: string;
  expiresAt?: Date | null;
  status?: "ACTIVE" | "DISABLED";
}

export interface ShortUrlRepository {
  create(input: CreateShortUrlInput): Promise<ShortUrl>;
  findByShortCode(shortCode: string): Promise<ShortUrl | null>;
}
