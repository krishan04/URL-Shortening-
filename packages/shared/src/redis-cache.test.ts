import { describe, it, expect, vi } from "vitest";
import {
  DEFAULT_CACHE_TTL_SECONDS,
  computeCacheTtlSeconds,
  createInMemoryUrlCache,
  createUpstashUrlCache,
} from "./redis-cache.js";

describe("redis-cache", () => {
  it("computes bounded TTLs from expiresAt", () => {
    const now = Date.parse("2026-06-01T12:00:00.000Z");

    expect(computeCacheTtlSeconds(null, now)).toBe(DEFAULT_CACHE_TTL_SECONDS);
    expect(computeCacheTtlSeconds("2026-06-01T12:05:00.000Z", now)).toBe(300);
    expect(computeCacheTtlSeconds("2026-06-02T12:00:00.000Z", now)).toBe(DEFAULT_CACHE_TTL_SECONDS);
    expect(computeCacheTtlSeconds("2026-06-01T12:00:00.000Z", now)).toBe(0);
    expect(computeCacheTtlSeconds("2026-06-01T11:59:00.000Z", now)).toBe(0);
  });

  it("handles Upstash GET hits, negative hits, SET, DEL, and PING", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            result: JSON.stringify({
              kind: "FOUND",
              data: {
                id: 100000,
                originalUrl: "https://example.com",
                status: "ACTIVE",
                expiresAt: null,
                deletedAt: null,
              },
            }),
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ result: JSON.stringify({ kind: "NOT_FOUND" }) }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: "OK" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: 1 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: "PONG" }), { status: 200 }));

    const cache = createUpstashUrlCache(
      { restUrl: "https://redis.upstash.example/", restToken: "secret-token" },
      { fetchFn: fetchMock, now: () => Date.parse("2026-06-01T12:00:00.000Z") }
    );

    const hit = await cache.getCachedUrl("q0U");
    expect(hit).toEqual({
      status: "HIT",
      payload: {
        id: 100000,
        originalUrl: "https://example.com",
        status: "ACTIVE",
        expiresAt: null,
        deletedAt: null,
      },
    });

    const neg = await cache.getCachedUrl("missing");
    expect(neg).toEqual({ status: "NOT_FOUND_CACHED" });

    await cache.setCachedUrl("q0U", {
      id: 100000,
      originalUrl: "https://example.com",
      status: "ACTIVE",
      expiresAt: "2026-06-01T12:02:00.000Z",
      deletedAt: null,
    });

    const setBody = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body));
    expect(setBody[0]).toBe("SET");
    expect(setBody[1]).toBe("url:q0U");
    expect(setBody[3]).toBe("EX");
    expect(setBody[4]).toBe(120);

    await cache.invalidateCachedUrl("q0U");
    const delBody = JSON.parse(String(fetchMock.mock.calls[3]?.[1]?.body));
    expect(delBody).toEqual(["DEL", "url:q0U"]);

    expect(await cache.ping()).toBe(true);
  });

  it("degrades gracefully to MISS on network or HTTP errors", async () => {
    const warn = vi.fn();
    const failingFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }));

    const cache = createUpstashUrlCache(
      { restUrl: "https://redis.upstash.example", restToken: "bad" },
      { fetchFn: failingFetch, logger: { warn } }
    );

    expect(await cache.getCachedUrl("q0U")).toEqual({ status: "MISS" });
    expect(await cache.getCachedUrl("q0U")).toEqual({ status: "MISS" });
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("supports in-memory cache expiration and invalidation", async () => {
    let currentTime = Date.parse("2026-06-01T12:00:00.000Z");
    const cache = createInMemoryUrlCache(() => currentTime);

    await cache.setNegativeCache("nope", 30);
    expect(await cache.getCachedUrl("nope")).toEqual({ status: "NOT_FOUND_CACHED" });

    currentTime += 30_000;
    expect(await cache.getCachedUrl("nope")).toEqual({ status: "MISS" });

    await cache.setCachedUrl("q0U", {
      id: 100000,
      originalUrl: "https://example.com",
      status: "ACTIVE",
      expiresAt: null,
      deletedAt: null,
    });
    expect((await cache.getCachedUrl("q0U")).status).toBe("HIT");

    await cache.invalidateCachedUrl("q0U");
    expect(await cache.getCachedUrl("q0U")).toEqual({ status: "MISS" });
  });
});
