import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, beforeAll, describe, expect, it } from "vitest";

import { encodeBase62 } from "../src/lib/base62.js";
import {
  createShortUrlRepository,
  isShortCodeUniqueViolation,
} from "../src/features/short-urls/index.js";

// Isolated test database. Never points at the development database, so the
// integration tests cannot delete or corrupt real data.
const TEST_DATABASE_URL = "postgresql://url_shortener:change_me@localhost:5432/url_shortener_test";

function createTestClient(): PrismaClient {
  return new PrismaClient({
    datasources: { db: { url: TEST_DATABASE_URL } },
    log: [],
  });
}

describe("isShortCodeUniqueViolation", () => {
  it("returns true for a P2002 whose target includes shortCode", () => {
    expect(isShortCodeUniqueViolation({ code: "P2002", meta: { target: ["shortCode"] } })).toBe(
      true
    );
  });

  it("returns true for a P2002 whose target string mentions shortCode", () => {
    expect(
      isShortCodeUniqueViolation({ code: "P2002", meta: { target: "ShortUrl_shortCode_key" } })
    ).toBe(true);
  });

  it("returns false for a P2002 on an unrelated field", () => {
    expect(
      isShortCodeUniqueViolation({ code: "P2002", meta: { target: ["someOtherField"] } })
    ).toBe(false);
  });

  it("returns false for a non-unique Prisma error", () => {
    expect(isShortCodeUniqueViolation({ code: "P2003", meta: { target: ["id"] } })).toBe(false);
  });

  it("returns false for a non-Prisma error", () => {
    expect(isShortCodeUniqueViolation(new Error("boom"))).toBe(false);
    expect(isShortCodeUniqueViolation(null)).toBe(false);
  });
});

describe("ShortUrlRepository", () => {
  let prisma: PrismaClient;
  let repository: ReturnType<typeof createShortUrlRepository>;

  beforeAll(() => {
    prisma = createTestClient();
    repository = createShortUrlRepository(prisma);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
  });

  beforeEach(async () => {
    await prisma.shortUrl.deleteMany({});
  });

  it("creates a record with a valid short code derived from the id", async () => {
    const created = await repository.create({
      originalUrl: "https://example.com/very/long/path",
    });

    expect(created.id).toBeGreaterThan(0n);
    expect(created.shortCode).toBe(encodeBase62(created.id));
    expect(created.originalUrl).toBe("https://example.com/very/long/path");
  });

  it("can be retrieved by short code", async () => {
    const created = await repository.create({ originalUrl: "https://example.com" });
    const found = await repository.findByShortCode(created.shortCode);

    expect(found).not.toBeNull();
    expect(found?.id).toBe(created.id);
    expect(found?.shortCode).toBe(created.shortCode);
  });

  it("returns null for an unknown short code", async () => {
    await expect(repository.findByShortCode("doesnotexist")).resolves.toBeNull();
  });

  it("persists default createdAt, updatedAt, and ACTIVE status", async () => {
    const created = await repository.create({ originalUrl: "https://example.com" });

    expect(created.status).toBe("ACTIVE");
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(created.updatedAt).toBeInstanceOf(Date);
    expect(created.createdAt.getTime()).toBeLessThanOrEqual(created.updatedAt.getTime());
  });

  it("persists a nullable expiresAt", async () => {
    const withoutExpiry = await repository.create({ originalUrl: "https://a.example" });
    expect(withoutExpiry.expiresAt).toBeNull();

    const expires = new Date("2030-01-01T00:00:00.000Z");
    const withExpiry = await repository.create({
      originalUrl: "https://b.example",
      expiresAt: expires,
    });
    expect(withExpiry.expiresAt).toEqual(expires);
  });

  it("persists DISABLED status", async () => {
    const created = await repository.create({
      originalUrl: "https://c.example",
      status: "DISABLED",
    });
    expect(created.status).toBe("DISABLED");
  });

  it("enforces the shortCode unique constraint at the database level", async () => {
    // The repository allocates fresh sequence IDs, so duplicate codes are
    // impossible by construction. This exercises the safety-net constraint
    // directly by inserting a conflicting shortCode with a different id.
    const [{ id: firstId }] = await prisma.$queryRawUnsafe<{ id: bigint }[]>(
      `SELECT nextval(pg_get_serial_sequence('"ShortUrl"', 'id')) AS id`
    );
    const code = encodeBase62(firstId);
    await prisma.shortUrl.create({
      data: { id: firstId, shortCode: code, originalUrl: "https://first.example" },
    });

    // Reuse the same code on a different id to hit the shortCode unique index.
    await expect(
      prisma.shortUrl.create({
        data: { id: firstId + 1n, shortCode: code, originalUrl: "https://second.example" },
      })
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("does not leave a visible row when a conflicting insert is rejected", async () => {
    const [{ id: firstId }] = await prisma.$queryRawUnsafe<{ id: bigint }[]>(
      `SELECT nextval(pg_get_serial_sequence('"ShortUrl"', 'id')) AS id`
    );
    const code = encodeBase62(firstId);
    await prisma.shortUrl.create({
      data: { id: firstId, shortCode: code, originalUrl: "https://keep.example" },
    });

    await expect(
      prisma.shortUrl.create({
        data: { id: firstId + 1n, shortCode: code, originalUrl: "https://duplicate.example" },
      })
    ).rejects.toBeDefined();

    // Only the original row remains; the rejected insert left nothing behind.
    const count = await prisma.shortUrl.count();
    expect(count).toBe(1);
  });
});
