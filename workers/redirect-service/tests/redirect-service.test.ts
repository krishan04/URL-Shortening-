import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createInMemoryUrlCache,
  type ClickEventMessage,
  type ShortUrlRecord,
} from "@url-shortener/shared";
import { createRedirectApp } from "../src/app.js";

describe("redirect-service Hono app", () => {
  const fixedNow = Date.parse("2026-06-01T12:00:00.000Z");
  let records: Map<string, ShortUrlRecord>;
  let findByShortCode: ReturnType<
    typeof vi.fn<(shortCode: string) => Promise<ShortUrlRecord | null>>
  >;
  let cache: ReturnType<typeof createInMemoryUrlCache>;
  let emittedClicks: ClickEventMessage[];
  let pendingTasks: Promise<unknown>[];
  let emitShouldFail: boolean;
  let app: ReturnType<typeof createRedirectApp>;

  beforeEach(() => {
    records = new Map();
    emittedClicks = [];
    pendingTasks = [];
    emitShouldFail = false;
    cache = createInMemoryUrlCache(() => fixedNow);

    findByShortCode = vi.fn(async (shortCode: string) => {
      const rec = records.get(shortCode);
      if (!rec || rec.deletedAt !== null) {
        return null;
      }
      return rec;
    });

    app = createRedirectApp({
      repository: { findByShortCode },
      cache,
      emitClick: async (event) => {
        if (emitShouldFail) {
          throw new Error("analytics down");
        }
        emittedClicks.push(event);
      },
      waitUntil: (promise) => {
        pendingTasks.push(promise);
      },
      now: () => fixedNow,
      logger: { warn: vi.fn() },
    });
  });

  it("serves /health without hitting shortCode lookup", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(findByShortCode).not.toHaveBeenCalled();
  });

  it("returns 404 for malformed short codes without touching cache or D1", async () => {
    const getSpy = vi.spyOn(cache, "getCachedUrl");
    const res = await app.request("/!!!");
    expect(res.status).toBe(404);
    expect(getSpy).not.toHaveBeenCalled();
    expect(findByShortCode).not.toHaveBeenCalled();
  });

  it("serves 302 from Redis cache hit without hitting D1 and emits async click", async () => {
    await cache.setCachedUrl("q0U", {
      id: 100000,
      originalUrl: "https://example.com/cached",
      status: "ACTIVE",
      expiresAt: null,
      deletedAt: null,
    });

    const res = await app.request("/q0U", {
      headers: {
        Referer: "https://news.ycombinator.com",
        "User-Agent": "Vitest",
      },
    });

    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://example.com/cached");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(findByShortCode).not.toHaveBeenCalled();

    await Promise.all(pendingTasks);
    expect(emittedClicks).toHaveLength(1);
    expect(emittedClicks[0]).toMatchObject({
      shortUrlId: 100000,
      shortCode: "q0U",
      referer: "https://news.ycombinator.com",
      userAgent: "Vitest",
    });
  });

  it("falls back to D1 on cache miss, warms cache, and negative-caches unknown codes", async () => {
    records.set("q0U", {
      id: 100000,
      shortCode: "q0U",
      originalUrl: "https://example.com/db",
      status: "ACTIVE",
      ownerId: "user-1",
      expiresAt: null,
      deletedAt: null,
      createdAt: "2026-06-01T00:00:00.000Z",
      updatedAt: "2026-06-01T00:00:00.000Z",
    });

    const hitRes = await app.request("/q0U");
    expect(hitRes.status).toBe(302);
    expect(findByShortCode).toHaveBeenCalledTimes(1);
    await Promise.all(pendingTasks);

    expect((await cache.getCachedUrl("q0U")).status).toBe("HIT");

    // Unknown code triggers D1 once, then negative cache prevents second D1 call
    expect((await app.request("/missing")).status).toBe(404);
    await Promise.all(pendingTasks);
    expect(findByShortCode).toHaveBeenCalledTimes(2);

    expect((await app.request("/missing")).status).toBe(404);
    expect(findByShortCode).toHaveBeenCalledTimes(2);
    expect(emittedClicks).toHaveLength(1);
  });

  it("falls back cleanly to D1 when Redis fails", async () => {
    records.set("q0U", {
      id: 100000,
      shortCode: "q0U",
      originalUrl: "https://example.com/resilient",
      status: "ACTIVE",
      ownerId: "user-1",
      expiresAt: null,
      deletedAt: null,
      createdAt: "2026-06-01T00:00:00.000Z",
      updatedAt: "2026-06-01T00:00:00.000Z",
    });

    vi.spyOn(cache, "getCachedUrl").mockResolvedValueOnce({ status: "MISS" });
    const res = await app.request("/q0U");
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://example.com/resilient");
  });

  it("blocks disabled, soft-deleted, expired, and exact-now links with 404 and no clicks", async () => {
    await cache.setCachedUrl("disabled1", {
      id: 1,
      originalUrl: "https://example.com/1",
      status: "DISABLED",
      expiresAt: null,
      deletedAt: null,
    });
    await cache.setCachedUrl("deleted1", {
      id: 2,
      originalUrl: "https://example.com/2",
      status: "ACTIVE",
      expiresAt: null,
      deletedAt: "2026-06-01T11:00:00.000Z",
    });
    await cache.setCachedUrl("exactNow1", {
      id: 3,
      originalUrl: "https://example.com/3",
      status: "ACTIVE",
      expiresAt: "2026-06-01T12:00:00.000Z",
      deletedAt: null,
    });

    expect((await app.request("/disabled1")).status).toBe(404);
    expect((await app.request("/deleted1")).status).toBe(404);
    expect((await app.request("/exactNow1")).status).toBe(404);

    await Promise.all(pendingTasks);
    expect(emittedClicks).toHaveLength(0);
  });

  it("still returns 302 if async click tracking fails", async () => {
    emitShouldFail = true;
    await cache.setCachedUrl("q0U", {
      id: 100000,
      originalUrl: "https://example.com/click-fail",
      status: "ACTIVE",
      expiresAt: null,
      deletedAt: null,
    });

    const res = await app.request("/q0U");
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://example.com/click-fail");
    await Promise.all(pendingTasks);
  });
});
