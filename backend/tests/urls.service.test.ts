import { describe, it, expect, beforeEach } from "vitest";
import type { ShortUrl } from "@prisma/client";
import { createUrlService } from "../src/features/short-urls/urls.service.js";
import type { UrlRepository } from "../src/features/short-urls/urls.types.js";
import { AppError } from "../src/shared/errors/app-error.js";

function createInMemoryRepository(): UrlRepository & { store: Map<string, ShortUrl> } {
  const store = new Map<string, ShortUrl>();
  let nextId = 1n;

  return {
    store,
    async create(input) {
      const id = nextId++;
      const shortCode = id.toString();
      const now = new Date();
      const record: ShortUrl = {
        id,
        shortCode,
        originalUrl: input.originalUrl,
        createdAt: now,
        updatedAt: now,
        expiresAt: input.expiresAt ?? null,
        status: input.status ?? "ACTIVE",
        deletedAt: null,
      };
      store.set(shortCode, record);
      return record;
    },
    async findByShortCode(shortCode) {
      const record = store.get(shortCode) ?? null;
      if (!record || record.deletedAt !== null) {
        return null;
      }
      return record;
    },
    async findByShortCodeForManagement(shortCode) {
      return store.get(shortCode) ?? null;
    },
    async disable(shortCode) {
      const record = store.get(shortCode);
      if (!record || record.deletedAt !== null) {
        return null;
      }
      const updated: ShortUrl = { ...record, status: "DISABLED", updatedAt: new Date() };
      store.set(shortCode, updated);
      return updated;
    },
    async enable(shortCode) {
      const record = store.get(shortCode);
      if (!record || record.deletedAt !== null) {
        return null;
      }
      const updated: ShortUrl = { ...record, status: "ACTIVE", updatedAt: new Date() };
      store.set(shortCode, updated);
      return updated;
    },
    async softDelete(shortCode) {
      const record = store.get(shortCode);
      if (!record || record.deletedAt !== null) {
        return false;
      }
      store.set(shortCode, { ...record, deletedAt: new Date(), updatedAt: new Date() });
      return true;
    },
    async updateExpiration(shortCode, expiresAt) {
      const record = store.get(shortCode);
      if (!record || record.deletedAt !== null) {
        return null;
      }
      const updated: ShortUrl = { ...record, expiresAt, updatedAt: new Date() };
      store.set(shortCode, updated);
      return updated;
    },
  };
}

describe("createUrlService", () => {
  const fixedNow = Date.parse("2026-06-01T12:00:00.000Z");
  let repo: ReturnType<typeof createInMemoryRepository>;
  let service: ReturnType<typeof createUrlService>;

  beforeEach(() => {
    repo = createInMemoryRepository();
    service = createUrlService(repo, { now: () => fixedNow });
  });

  it("resolves an active unexpired link for redirect", async () => {
    const created = await service.createUrl("https://example.com/ok", undefined, {
      shortUrlBase: "https://sho.rt",
    });

    const resolved = await service.resolveForRedirect(created.shortCode);
    expect(resolved).toEqual({
      originalUrl: "https://example.com/ok",
      shortUrlId: 1n,
    });
  });

  it("rejects malformed short codes in resolveForRedirect with INVALID_SHORT_CODE", async () => {
    await expect(service.resolveForRedirect("!!!")).rejects.toMatchObject({
      name: "AppError",
      code: "INVALID_SHORT_CODE",
      status: 400,
    });
  });

  it("returns null in resolveForRedirect when disabled, deleted, or expired", async () => {
    const created = await service.createUrl("https://example.com/state", undefined, {
      shortUrlBase: "https://sho.rt",
    });

    await service.disableUrl(created.shortCode);
    expect(await service.resolveForRedirect(created.shortCode)).toBeNull();

    await service.enableUrl(created.shortCode);
    expect(await service.resolveForRedirect(created.shortCode)).not.toBeNull();

    await service.updateExpiration(created.shortCode, "2026-06-01T12:00:00.001Z");
    const exactNowService = createUrlService(repo, {
      now: () => Date.parse("2026-06-01T12:00:00.001Z"),
    });
    expect(await exactNowService.resolveForRedirect(created.shortCode)).toBeNull();

    await service.softDeleteUrl(created.shortCode);
    expect(await service.resolveForRedirect(created.shortCode)).toBeNull();
  });

  it("refuses to re-enable a soft-deleted URL", async () => {
    const created = await service.createUrl("https://example.com/del", undefined, {
      shortUrlBase: "https://sho.rt",
    });
    expect(await service.softDeleteUrl(created.shortCode)).toBe(true);
    expect(await service.enableUrl(created.shortCode)).toBeNull();
  });

  it("updates and clears expiration while rejecting past or equal timestamps", async () => {
    const created = await service.createUrl("https://example.com/exp", undefined, {
      shortUrlBase: "https://sho.rt",
    });

    const updated = await service.updateExpiration(created.shortCode, "2026-06-02T00:00:00.000Z");
    expect(updated?.expiresAt).toBe("2026-06-02T00:00:00.000Z");

    const cleared = await service.updateExpiration(created.shortCode, null);
    expect(cleared?.expiresAt).toBeNull();

    await expect(
      service.updateExpiration(created.shortCode, "2026-06-01T12:00:00.000Z")
    ).rejects.toBeInstanceOf(AppError);
  });

  it("maps Prisma connectivity failures to 503 ServiceUnavailableError", async () => {
    repo.findByShortCode = async () => {
      throw Object.assign(new Error("connect ECONNREFUSED"), { code: "P1001" });
    };

    await expect(service.resolveForRedirect("abc")).rejects.toMatchObject({
      code: "SERVICE_UNAVAILABLE",
      status: 503,
    });
  });
});
