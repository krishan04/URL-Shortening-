import { describe, it, expect, beforeEach } from "vitest";
import {
  ACTOR_ID_HEADER,
  GATEWAY_SECRET_HEADER,
  type AnalyticsSummaryData,
  type ClickEventMessage,
  type D1ShortUrlRepository,
  type ShortUrlRecord,
} from "@url-shortener/shared";
import { createAnalyticsApp, filterValidClickEvents } from "../src/app.js";

function createInMemoryAnalyticsRepo(): D1ShortUrlRepository & {
  records: Map<string, ShortUrlRecord>;
  clicks: ClickEventMessage[];
} {
  const records = new Map<string, ShortUrlRecord>();
  const clicks: ClickEventMessage[] = [];

  return {
    records,
    clicks,
    async create(input) {
      const record: ShortUrlRecord = {
        id: input.id,
        shortCode: input.shortCode,
        originalUrl: input.originalUrl,
        status: input.status ?? "ACTIVE",
        ownerId: input.ownerId,
        expiresAt: input.expiresAt ?? null,
        deletedAt: null,
        createdAt: "2026-06-01T00:00:00.000Z",
        updatedAt: "2026-06-01T00:00:00.000Z",
      };
      records.set(input.shortCode, record);
      return record;
    },
    async findByShortCode(shortCode) {
      const rec = records.get(shortCode);
      return rec && rec.deletedAt === null ? rec : null;
    },
    async findByShortCodeForManagement(shortCode) {
      return records.get(shortCode) ?? null;
    },
    async listByOwner(ownerId) {
      return {
        items: Array.from(records.values()).filter(
          (r) => r.ownerId === ownerId && r.deletedAt === null
        ),
        nextCursor: null,
      };
    },
    async updateStatus() {
      return null;
    },
    async softDelete() {
      return false;
    },
    async updateExpiration() {
      return null;
    },
    async insertClickBatch(events) {
      clicks.push(...events);
    },
    async getAnalyticsSummary(shortCode): Promise<AnalyticsSummaryData> {
      const matched = clicks.filter((c) => c.shortCode === shortCode);
      const dailyMap = new Map<string, number>();
      const countryMap = new Map<string, number>();
      const refererMap = new Map<string, number>();

      for (const click of matched) {
        const day = click.clickedAt.slice(0, 10);
        dailyMap.set(day, (dailyMap.get(day) ?? 0) + 1);
        const country = click.country ?? "UNKNOWN";
        countryMap.set(country, (countryMap.get(country) ?? 0) + 1);
        const referer = click.referer ?? "DIRECT";
        refererMap.set(referer, (refererMap.get(referer) ?? 0) + 1);
      }

      return {
        shortCode,
        totalClicks: matched.length,
        dailyClicks: Array.from(dailyMap.entries()).map(([date, count]) => ({
          date,
          clicks: count,
        })),
        topCountries: Array.from(countryMap.entries()).map(([country, count]) => ({
          country,
          clicks: count,
        })),
        topReferers: Array.from(refererMap.entries()).map(([referer, count]) => ({
          referer,
          clicks: count,
        })),
      };
    },
  };
}

describe("analytics-service Hono app", () => {
  const gatewaySecret = "analytics-gateway-secret";
  const fixedNow = Date.parse("2026-06-01T12:00:00.000Z");
  let repo: ReturnType<typeof createInMemoryAnalyticsRepo>;
  let ownerHeaders: Record<string, string>;
  let otherHeaders: Record<string, string>;
  let app: ReturnType<typeof createAnalyticsApp>;

  beforeEach(async () => {
    repo = createInMemoryAnalyticsRepo();
    ownerHeaders = {
      [ACTOR_ID_HEADER]: "user-1",
      [GATEWAY_SECRET_HEADER]: gatewaySecret,
    };
    otherHeaders = {
      [ACTOR_ID_HEADER]: "user-2",
      [GATEWAY_SECRET_HEADER]: gatewaySecret,
    };
    app = createAnalyticsApp({
      repository: repo,
      internalGatewaySecret: gatewaySecret,
      now: () => fixedNow,
    });

    await repo.create({
      id: 100000,
      shortCode: "q0U",
      originalUrl: "https://example.com",
      ownerId: "user-1",
    });
  });

  it("serves health probes", async () => {
    expect((await app.request("/health")).status).toBe(200);
    expect((await app.request("/api/v1/analytics/health")).status).toBe(200);
  });

  it("filters malformed click payloads and ingests valid click batches", async () => {
    const valid = filterValidClickEvents([
      {
        shortUrlId: 100000,
        shortCode: "q0U",
        clickedAt: "2026-06-01T12:00:00.000Z",
        country: "IN",
        referer: null,
        userAgent: "curl",
      },
      { bad: true },
    ]);
    expect(valid).toHaveLength(1);

    const res = await app.request("/internal/clicks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        events: [
          {
            shortUrlId: 100000,
            shortCode: "q0U",
            clickedAt: "2026-06-01T12:00:00.000Z",
            country: "IN",
            referer: "https://news.ycombinator.com",
            userAgent: "Browser",
          },
          { invalid: "payload" },
        ],
      }),
    });

    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ success: true, data: { accepted: 1 } });
    expect(repo.clicks).toHaveLength(1);
  });

  it("enforces auth and ownership and retains stats for soft-deleted URLs", async () => {
    await repo.insertClickBatch([
      {
        shortUrlId: 100000,
        shortCode: "q0U",
        clickedAt: "2026-06-01T10:00:00.000Z",
        country: "US",
        referer: null,
        userAgent: null,
      },
      {
        shortUrlId: 100000,
        shortCode: "q0U",
        clickedAt: "2026-06-01T11:00:00.000Z",
        country: "IN",
        referer: "https://google.com",
        userAgent: null,
      },
    ]);

    // Soft-delete the URL record — analytics must still be retained
    const existing = repo.records.get("q0U")!;
    repo.records.set("q0U", { ...existing, deletedAt: "2026-06-01T11:30:00.000Z" });

    expect((await app.request("/api/v1/analytics/q0U")).status).toBe(401);
    expect(
      (
        await app.request("/api/v1/analytics/q0U", {
          headers: { [ACTOR_ID_HEADER]: "user-1", [GATEWAY_SECRET_HEADER]: "wrong" },
        })
      ).status
    ).toBe(401);
    expect(
      (
        await app.request("/api/v1/analytics/q0U", {
          headers: otherHeaders,
        })
      ).status
    ).toBe(403);

    const res = await app.request("/api/v1/analytics/q0U", {
      headers: ownerHeaders,
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      success: boolean;
      data: AnalyticsSummaryData;
    };
    expect(json.data.totalClicks).toBe(2);
    expect(json.data.topCountries).toHaveLength(2);
    expect(json.data.topReferers).toHaveLength(2);
  });
});
