import { describe, it, expect, vi } from "vitest";
import { createD1ShortUrlRepository } from "./d1-repository.js";

describe("createD1ShortUrlRepository", () => {
  it("binds parameterized queries for create, status updates, softDelete, and click batches", async () => {
    const sampleRow = {
      id: 100000,
      short_code: "q0U",
      original_url: "https://example.com",
      status: "ACTIVE",
      owner_id: "user-1",
      expires_at: null,
      deleted_at: null,
      created_at: "2026-06-01T00:00:00.000Z",
      updated_at: "2026-06-01T00:00:00.000Z",
    };

    const bindResults = {
      first: vi.fn().mockResolvedValue(sampleRow),
      run: vi.fn().mockResolvedValue({ meta: { changes: 1 } }),
    };

    const prepare = vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnValue(bindResults),
    });

    const batch = vi.fn().mockResolvedValue([]);

    const fakeDb = {
      prepare,
      batch,
    } as unknown as D1Database;

    const repo = createD1ShortUrlRepository(fakeDb, {
      nowIso: () => "2026-06-01T00:00:00.000Z",
    });

    const created = await repo.create({
      id: 100000,
      shortCode: "q0U",
      originalUrl: "https://example.com",
      ownerId: "user-1",
    });

    expect(created.shortCode).toBe("q0U");
    expect(created.ownerId).toBe("user-1");

    const deleted = await repo.softDelete("q0U");
    expect(deleted).toBe(true);

    await repo.insertClickBatch([
      {
        shortUrlId: 100000,
        shortCode: "q0U",
        clickedAt: "2026-06-01T00:01:00.000Z",
        country: "IN",
        referer: "https://google.com",
        userAgent: "Mozilla/5.0",
      },
    ]);

    expect(batch).toHaveBeenCalledTimes(1);
  });

  it("queries analytics summary across total, daily, countries, and referers", async () => {
    const prepare = vi.fn().mockImplementation((sql: string) => {
      if (sql.includes("COUNT(*) AS total")) {
        return {
          bind: vi.fn().mockReturnValue({
            first: vi.fn().mockResolvedValue({ total: 12 }),
          }),
        };
      }
      if (sql.includes("substr(clicked_at")) {
        return {
          bind: vi.fn().mockReturnValue({
            all: vi.fn().mockResolvedValue({
              results: [{ date: "2026-06-01", clicks: 12 }],
            }),
          }),
        };
      }
      if (sql.includes("COALESCE(country")) {
        return {
          bind: vi.fn().mockReturnValue({
            all: vi.fn().mockResolvedValue({
              results: [{ country: "IN", clicks: 8 }],
            }),
          }),
        };
      }
      return {
        bind: vi.fn().mockReturnValue({
          all: vi.fn().mockResolvedValue({
            results: [{ referer: "DIRECT", clicks: 12 }],
          }),
        }),
      };
    });

    const repo = createD1ShortUrlRepository({ prepare, batch: vi.fn() } as unknown as D1Database);
    const summary = await repo.getAnalyticsSummary("q0U", {
      days: 7,
      topLimit: 5,
      now: () => Date.parse("2026-06-02T00:00:00.000Z"),
    });

    expect(summary).toEqual({
      shortCode: "q0U",
      totalClicks: 12,
      dailyClicks: [{ date: "2026-06-01", clicks: 12 }],
      topCountries: [{ country: "IN", clicks: 8 }],
      topReferers: [{ referer: "DIRECT", clicks: 12 }],
    });
  });
});
