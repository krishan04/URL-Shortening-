import { describe, it, expect, vi } from "vitest";
import {
  createInMemoryRateLimiter,
  createUpstashRateLimiter,
  rateLimitCounterKey,
} from "./rate-limit.js";

describe("rate-limit", () => {
  it("formats predictable Redis keys for scopes and subjects", () => {
    expect(rateLimitCounterKey("url_availability", "203.0.113.10")).toBe(
      "ratelimit:url_availability:203.0.113.10"
    );
  });

  it("enforces fixed-window limits and resets after window expiry in memory", async () => {
    let nowMs = Date.parse("2026-12-09T12:00:00.000Z");
    const limiter = createInMemoryRateLimiter(() => nowMs);

    const r1 = await limiter.check({
      scope: "url_availability",
      key: "203.0.113.10",
      limit: 2,
      windowSeconds: 60,
    });
    expect(r1).toEqual({ allowed: true, limit: 2, remaining: 1, resetSeconds: 60 });

    nowMs += 15_000;
    const r2 = await limiter.check({
      scope: "url_availability",
      key: "203.0.113.10",
      limit: 2,
      windowSeconds: 60,
    });
    expect(r2).toEqual({ allowed: true, limit: 2, remaining: 0, resetSeconds: 45 });

    const r3 = await limiter.check({
      scope: "url_availability",
      key: "203.0.113.10",
      limit: 2,
      windowSeconds: 60,
    });
    expect(r3).toEqual({ allowed: false, limit: 2, remaining: 0, resetSeconds: 45 });

    // Window expires cleanly
    nowMs += 45_000;
    const r4 = await limiter.check({
      scope: "url_availability",
      key: "203.0.113.10",
      limit: 2,
      windowSeconds: 60,
    });
    expect(r4).toEqual({ allowed: true, limit: 2, remaining: 1, resetSeconds: 60 });
  });

  it("issues INCR + EXPIRE on first hit and checks TTL when limit is exceeded on Upstash", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      // Call 1: count=1 -> sets EXPIRE 60
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: 1 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: 1 }), { status: 200 }))
      // Call 2: count=2 (at limit) -> no EXPIRE or TTL needed
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: 2 }), { status: 200 }))
      // Call 3: count=3 (over limit) -> checks TTL
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: 3 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: 42 }), { status: 200 }))
      // ping
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: "PONG" }), { status: 200 }));

    const limiter = createUpstashRateLimiter(
      { restUrl: "https://redis.upstash.example/", restToken: "secret" },
      { fetchFn: fetchMock }
    );

    const rule = { scope: "url_availability", key: "198.51.100.7", limit: 2, windowSeconds: 60 };
    expect(await limiter.check(rule)).toEqual({
      allowed: true,
      limit: 2,
      remaining: 1,
      resetSeconds: 60,
    });
    expect(await limiter.check(rule)).toEqual({
      allowed: true,
      limit: 2,
      remaining: 0,
      resetSeconds: 60,
    });
    expect(await limiter.check(rule)).toEqual({
      allowed: false,
      limit: 2,
      remaining: 0,
      resetSeconds: 42,
    });

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual([
      "INCR",
      "ratelimit:url_availability:198.51.100.7",
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual([
      "EXPIRE",
      "ratelimit:url_availability:198.51.100.7",
      60,
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[4]?.[1]?.body))).toEqual([
      "TTL",
      "ratelimit:url_availability:198.51.100.7",
    ]);
    expect(await limiter.ping?.()).toBe(true);
  });

  it("heals missing TTL (-1) when over limit on Upstash", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: 5 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: -1 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: 1 }), { status: 200 }));

    const limiter = createUpstashRateLimiter(
      { restUrl: "https://redis.upstash.example", restToken: "secret" },
      { fetchFn: fetchMock }
    );

    const result = await limiter.check({
      scope: "url_availability",
      key: "local",
      limit: 3,
      windowSeconds: 60,
    });
    expect(result).toEqual({ allowed: false, limit: 3, remaining: 0, resetSeconds: 60 });
    expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toEqual([
      "EXPIRE",
      "ratelimit:url_availability:local",
      60,
    ]);
  });

  it("fails open cleanly on Upstash HTTP or network errors", async () => {
    const warn = vi.fn();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }));

    const limiter = createUpstashRateLimiter(
      { restUrl: "https://redis.upstash.example", restToken: "bad" },
      { fetchFn: fetchMock, logger: { warn } }
    );

    const rule = { scope: "url_availability", key: "local", limit: 10, windowSeconds: 60 };
    expect(await limiter.check(rule)).toEqual({
      allowed: true,
      limit: 10,
      remaining: 10,
      resetSeconds: 60,
    });
    expect(await limiter.check(rule)).toEqual({
      allowed: true,
      limit: 10,
      remaining: 10,
      resetSeconds: 60,
    });
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
