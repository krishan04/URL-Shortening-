import { describe, it, expect, beforeEach } from "vitest";
import {
  ACTOR_ID_HEADER,
  GATEWAY_SECRET_HEADER,
  createInMemoryUrlCache,
  encodeBase62,
  type D1ShortUrlRepository,
  type ShortUrlRecord,
} from "@url-shortener/shared";
import { createUrlApp } from "../src/app.js";

function createInMemoryD1Repo(nowIso: () => string): D1ShortUrlRepository & {
  records: Map<string, ShortUrlRecord>;
} {
  const records = new Map<string, ShortUrlRecord>();

  return {
    records,
    async create(input) {
      if (records.has(input.shortCode)) {
        throw new Error("UNIQUE constraint failed: short_urls.short_code");
      }
      const ts = nowIso();
      const record: ShortUrlRecord = {
        id: input.id,
        shortCode: input.shortCode,
        originalUrl: input.originalUrl,
        status: input.status ?? "ACTIVE",
        ownerId: input.ownerId,
        expiresAt: input.expiresAt ?? null,
        deletedAt: null,
        createdAt: ts,
        updatedAt: ts,
      };
      records.set(input.shortCode, record);
      return record;
    },
    async findByShortCode(shortCode) {
      const record = records.get(shortCode);
      if (!record || record.deletedAt !== null) {
        return null;
      }
      return record;
    },
    async findByShortCodeForManagement(shortCode) {
      return records.get(shortCode) ?? null;
    },
    async listByOwner(ownerId, options = {}) {
      const limit = options.limit ?? 20;
      const all = Array.from(records.values()).filter(
        (r) => r.ownerId === ownerId && r.deletedAt === null
      );
      return { items: all.slice(0, limit), nextCursor: null };
    },
    async updateStatus(shortCode, status) {
      const record = records.get(shortCode);
      if (!record || record.deletedAt !== null) {
        return null;
      }
      const updated: ShortUrlRecord = { ...record, status, updatedAt: nowIso() };
      records.set(shortCode, updated);
      return updated;
    },
    async softDelete(shortCode) {
      const record = records.get(shortCode);
      if (!record || record.deletedAt !== null) {
        return false;
      }
      records.set(shortCode, { ...record, deletedAt: nowIso(), updatedAt: nowIso() });
      return true;
    },
    async updateExpiration(shortCode, expiresAt) {
      const record = records.get(shortCode);
      if (!record || record.deletedAt !== null) {
        return null;
      }
      const updated: ShortUrlRecord = { ...record, expiresAt, updatedAt: nowIso() };
      records.set(shortCode, updated);
      return updated;
    },
    async insertClickBatch() {},
    async getAnalyticsSummary(shortCode) {
      return {
        shortCode,
        totalClicks: 0,
        dailyClicks: [],
        topCountries: [],
        topReferers: [],
      };
    },
  };
}

describe("url-service Hono app", () => {
  const gatewaySecret = "test-internal-gateway-secret";
  const fixedNow = Date.parse("2026-06-01T12:00:00.000Z");
  let nextSeq: bigint;
  let repo: ReturnType<typeof createInMemoryD1Repo>;
  let cache: ReturnType<typeof createInMemoryUrlCache>;
  let dbReady: boolean;
  let ownerHeaders: Record<string, string>;
  let otherHeaders: Record<string, string>;
  let app: ReturnType<typeof createUrlApp>;

  beforeEach(async () => {
    nextSeq = 100000n;
    dbReady = true;
    repo = createInMemoryD1Repo(() => new Date(fixedNow).toISOString());
    cache = createInMemoryUrlCache(() => fixedNow);
    ownerHeaders = {
      [ACTOR_ID_HEADER]: "user-1",
      [GATEWAY_SECRET_HEADER]: gatewaySecret,
    };
    otherHeaders = {
      [ACTOR_ID_HEADER]: "user-2",
      [GATEWAY_SECRET_HEADER]: gatewaySecret,
    };

    app = createUrlApp({
      repository: repo,
      idAllocator: {
        async allocateId() {
          const id = nextSeq++;
          return { id: id.toString(), shortCode: encodeBase62(id) };
        },
      },
      cache,
      checkDbReady: async () => dbReady,
      shortUrlBase: "https://sho.rt/",
      internalGatewaySecret: gatewaySecret,
      now: () => fixedNow,
    });
  });

  it("serves health and readiness endpoints", async () => {
    const health = await app.request("/api/v1/health");
    expect(health.status).toBe(200);

    const ready = await app.request("/api/v1/health/ready");
    expect(ready.status).toBe(200);

    dbReady = false;
    const unready = await app.request("/api/v1/health/ready");
    expect(unready.status).toBe(503);
  });

  it("rejects missing or spoofed gateway headers and creates URLs when trusted actor is present", async () => {
    const unauth = await app.request("/api/v1/urls", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ longUrl: "https://example.com/path" }),
    });
    expect(unauth.status).toBe(401);

    const spoofed = await app.request("/api/v1/urls", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [ACTOR_ID_HEADER]: "user-1",
        [GATEWAY_SECRET_HEADER]: "wrong-secret",
      },
      body: JSON.stringify({ longUrl: "https://example.com/path" }),
    });
    expect(spoofed.status).toBe(401);

    const res = await app.request("/api/v1/urls", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...ownerHeaders,
      },
      body: JSON.stringify({
        longUrl: "https://example.com/path",
        expiresAt: "2026-06-02T12:00:00.000Z",
      }),
    });

    expect(res.status).toBe(201);
    const json = (await res.json()) as {
      success: boolean;
      data: { shortCode: string; shortUrl: string };
    };
    expect(json.success).toBe(true);
    expect(json.data.shortCode).toBe("q0U");
    expect(json.data.shortUrl).toBe("https://sho.rt/q0U");

    const cached = await cache.getCachedUrl("q0U");
    expect(cached).toMatchObject({
      status: "HIT",
      payload: { originalUrl: "https://example.com/path", status: "ACTIVE" },
    });
  });

  it("rejects invalid JSON, bad URL schemes, and non-future expirations", async () => {
    const badJson = await app.request("/api/v1/urls", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...ownerHeaders,
      },
      body: "{bad",
    });
    expect(badJson.status).toBe(400);

    const badScheme = await app.request("/api/v1/urls", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...ownerHeaders,
      },
      body: JSON.stringify({ longUrl: "javascript:alert(1)" }),
    });
    expect(badScheme.status).toBe(400);

    const equalNow = await app.request("/api/v1/urls", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...ownerHeaders,
      },
      body: JSON.stringify({
        longUrl: "https://example.com",
        expiresAt: "2026-06-01T12:00:00.000Z",
      }),
    });
    expect(equalNow.status).toBe(400);
  });

  it("enforces owner permissions and invalidates Redis on lifecycle mutations", async () => {
    const createRes = await app.request("/api/v1/urls", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...ownerHeaders,
      },
      body: JSON.stringify({ longUrl: "https://example.com/owned" }),
    });
    const { data } = (await createRes.json()) as { data: { shortCode: string } };
    const code = data.shortCode;

    // Non-owner forbidden
    const forbidden = await app.request(`/api/v1/urls/${code}/disable`, {
      method: "PATCH",
      headers: otherHeaders,
    });
    expect(forbidden.status).toBe(403);

    // Owner disable invalidates cache
    const disableRes = await app.request(`/api/v1/urls/${code}/disable`, {
      method: "PATCH",
      headers: ownerHeaders,
    });
    expect(disableRes.status).toBe(200);
    expect(await cache.getCachedUrl(code)).toEqual({ status: "MISS" });

    // Re-warm cache then re-enable -> invalidates cache
    await cache.setCachedUrl(code, {
      id: 100000,
      originalUrl: "https://example.com/owned",
      status: "DISABLED",
      expiresAt: null,
      deletedAt: null,
    });
    const enableRes = await app.request(`/api/v1/urls/${code}/enable`, {
      method: "PATCH",
      headers: ownerHeaders,
    });
    expect(enableRes.status).toBe(200);
    expect(await cache.getCachedUrl(code)).toEqual({ status: "MISS" });

    // Update & clear expiration
    const expRes = await app.request(`/api/v1/urls/${code}/expiration`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...ownerHeaders,
      },
      body: JSON.stringify({ expiresAt: "2026-06-05T00:00:00.000Z" }),
    });
    expect(expRes.status).toBe(200);

    const clearRes = await app.request(`/api/v1/urls/${code}/expiration`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...ownerHeaders,
      },
      body: JSON.stringify({ expiresAt: null }),
    });
    expect(clearRes.status).toBe(200);

    // Soft delete hides metadata and blocks re-enable
    const delRes = await app.request(`/api/v1/urls/${code}`, {
      method: "DELETE",
      headers: ownerHeaders,
    });
    expect(delRes.status).toBe(200);
    expect((await app.request(`/api/v1/urls/${code}`)).status).toBe(404);
    expect(
      (
        await app.request(`/api/v1/urls/${code}/enable`, {
          method: "PATCH",
          headers: ownerHeaders,
        })
      ).status
    ).toBe(404);
    await app.request("/api/v1/urls", {
      method: "POST",
      headers: { ...ownerHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ longUrl: "https://example.com/one" }),
    });

    const listRes = await app.request("/api/v1/urls", {
      headers: ownerHeaders,
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      data: { items: Array<{ shortCode: string; longUrl: string }> };
    };
    expect(listJson.data.items).toHaveLength(1);
    expect(listJson.data.items[0]?.longUrl).toBe("https://example.com/one");

    const otherListRes = await app.request("/api/v1/urls", {
      headers: otherHeaders,
    });
    const otherListJson = (await otherListRes.json()) as {
      data: { items: Array<{ shortCode: string }> };
    };
    expect(otherListJson.data.items).toHaveLength(0);
  });

  it("supports custom aliases, checks availability, rejects collisions with 409, and skips taken auto-codes", async () => {
    const avail1 = await app.request("/api/v1/urls/launch-2026/availability");
    expect(avail1.status).toBe(200);
    expect(await avail1.json()).toMatchObject({
      success: true,
      data: { shortCode: "launch-2026", available: true },
    });

    const createCustom = await app.request("/api/v1/urls", {
      method: "POST",
      headers: { ...ownerHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        longUrl: "https://example.com/launch",
        customCode: "launch-2026",
      }),
    });
    expect(createCustom.status).toBe(201);
    expect(await createCustom.json()).toMatchObject({
      success: true,
      data: {
        shortCode: "launch-2026",
        shortUrl: "https://sho.rt/launch-2026",
      },
    });

    const avail2 = await app.request("/api/v1/urls/launch-2026/availability");
    expect(await avail2.json()).toMatchObject({
      success: true,
      data: { shortCode: "launch-2026", available: false },
    });

    const dupCustom = await app.request("/api/v1/urls", {
      method: "POST",
      headers: { ...otherHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        longUrl: "https://example.com/other",
        customCode: "launch-2026",
      }),
    });
    expect(dupCustom.status).toBe(409);

    const reservedRes = await app.request("/api/v1/urls", {
      method: "POST",
      headers: { ...ownerHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        longUrl: "https://example.com/reserved",
        customCode: "health",
      }),
    });
    expect(reservedRes.status).toBe(400);

    // Pre-claim the next auto-generated code (100000n -> q0U) and ensure auto-generation skips to next ID
    const preClaimedCode = encodeBase62(100000n);
    const preClaim = await app.request("/api/v1/urls", {
      method: "POST",
      headers: { ...ownerHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        longUrl: "https://example.com/preclaimed",
        customCode: preClaimedCode,
      }),
    });
    expect(preClaim.status).toBe(201);

    const autoRes = await app.request("/api/v1/urls", {
      method: "POST",
      headers: { ...ownerHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ longUrl: "https://example.com/auto" }),
    });
    expect(autoRes.status).toBe(201);
    const autoJson = (await autoRes.json()) as { data: { shortCode: string } };
    expect(autoJson.data.shortCode).not.toBe(preClaimedCode);
  });
});
