import type {
  AnalyticsSummaryData,
  ClickEventMessage,
  ShortUrlRecord,
  ShortUrlStatus,
} from "./types.js";

interface ShortUrlRow {
  id: number;
  short_code: string;
  original_url: string;
  status: string;
  owner_id: string | null;
  expires_at: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapRow(row: ShortUrlRow): ShortUrlRecord {
  return {
    id: row.id,
    shortCode: row.short_code,
    originalUrl: row.original_url,
    status: row.status as ShortUrlStatus,
    ownerId: row.owner_id,
    expiresAt: row.expires_at,
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface CreateD1ShortUrlInput {
  id: number;
  shortCode: string;
  originalUrl: string;
  ownerId: string | null;
  expiresAt?: string | null;
  status?: ShortUrlStatus;
}

export interface AnalyticsQueryOptions {
  days?: number;
  topLimit?: number;
  now?: () => number;
}

export interface ListByOwnerOptions {
  limit?: number;
  cursor?: string;
}

export interface D1ShortUrlRepository {
  create(input: CreateD1ShortUrlInput): Promise<ShortUrlRecord>;
  findByShortCode(shortCode: string): Promise<ShortUrlRecord | null>;
  findByShortCodeForManagement(shortCode: string): Promise<ShortUrlRecord | null>;
  listByOwner(
    ownerId: string,
    options?: ListByOwnerOptions
  ): Promise<{ items: ShortUrlRecord[]; nextCursor: string | null }>;
  updateStatus(shortCode: string, status: ShortUrlStatus): Promise<ShortUrlRecord | null>;
  softDelete(shortCode: string): Promise<boolean>;
  updateExpiration(shortCode: string, expiresAt: string | null): Promise<ShortUrlRecord | null>;
  insertClickBatch(events: ClickEventMessage[]): Promise<void>;
  getAnalyticsSummary(
    shortCode: string,
    options?: AnalyticsQueryOptions
  ): Promise<AnalyticsSummaryData>;
}

const SELECT_COLUMNS = `id, short_code, original_url, status, owner_id, expires_at, deleted_at, created_at, updated_at`;

export function createD1ShortUrlRepository(
  db: D1Database,
  options: { nowIso?: () => string } = {}
): D1ShortUrlRepository {
  const nowIso = options.nowIso ?? (() => new Date().toISOString());

  return {
    async create(input) {
      const timestamp = nowIso();
      const row = await db
        .prepare(
          `INSERT INTO short_urls (id, short_code, original_url, status, owner_id, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           RETURNING ${SELECT_COLUMNS}`
        )
        .bind(
          input.id,
          input.shortCode,
          input.originalUrl,
          input.status ?? "ACTIVE",
          input.ownerId,
          input.expiresAt ?? null,
          timestamp,
          timestamp
        )
        .first<ShortUrlRow>();

      if (!row) {
        throw new Error("Failed to insert short_urls row into D1");
      }

      return mapRow(row);
    },

    async findByShortCode(shortCode) {
      const row = await db
        .prepare(
          `SELECT ${SELECT_COLUMNS}
           FROM short_urls
           WHERE short_code = ? AND deleted_at IS NULL
           LIMIT 1`
        )
        .bind(shortCode)
        .first<ShortUrlRow>();

      return row ? mapRow(row) : null;
    },

    async findByShortCodeForManagement(shortCode) {
      const row = await db
        .prepare(
          `SELECT ${SELECT_COLUMNS}
           FROM short_urls
           WHERE short_code = ?
           LIMIT 1`
        )
        .bind(shortCode)
        .first<ShortUrlRow>();

      return row ? mapRow(row) : null;
    },

    async listByOwner(ownerId, queryOptions = {}) {
      const limit = Math.min(50, Math.max(1, Math.trunc(queryOptions.limit ?? 20)));
      const cursor = queryOptions.cursor;

      const stmt = cursor
        ? db
            .prepare(
              `SELECT ${SELECT_COLUMNS}
               FROM short_urls
               WHERE owner_id = ? AND deleted_at IS NULL AND created_at < ?
               ORDER BY created_at DESC, id DESC
               LIMIT ?`
            )
            .bind(ownerId, cursor, limit + 1)
        : db
            .prepare(
              `SELECT ${SELECT_COLUMNS}
               FROM short_urls
               WHERE owner_id = ? AND deleted_at IS NULL
               ORDER BY created_at DESC, id DESC
               LIMIT ?`
            )
            .bind(ownerId, limit + 1);

      const res = await stmt.all<ShortUrlRow>();
      const rows = res.results ?? [];
      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      const items = sliced.map(mapRow);
      const nextCursor = hasMore && items.length > 0 ? items[items.length - 1]!.createdAt : null;

      return { items, nextCursor };
    },

    async updateStatus(shortCode, status) {
      const timestamp = nowIso();
      const row = await db
        .prepare(
          `UPDATE short_urls
           SET status = ?, updated_at = ?
           WHERE short_code = ? AND deleted_at IS NULL
           RETURNING ${SELECT_COLUMNS}`
        )
        .bind(status, timestamp, shortCode)
        .first<ShortUrlRow>();

      return row ? mapRow(row) : null;
    },

    async softDelete(shortCode) {
      const timestamp = nowIso();
      const result = await db
        .prepare(
          `UPDATE short_urls
           SET deleted_at = ?, updated_at = ?
           WHERE short_code = ? AND deleted_at IS NULL`
        )
        .bind(timestamp, timestamp, shortCode)
        .run();

      return (result.meta.changes ?? 0) > 0;
    },

    async updateExpiration(shortCode, expiresAt) {
      const timestamp = nowIso();
      const row = await db
        .prepare(
          `UPDATE short_urls
           SET expires_at = ?, updated_at = ?
           WHERE short_code = ? AND deleted_at IS NULL
           RETURNING ${SELECT_COLUMNS}`
        )
        .bind(expiresAt, timestamp, shortCode)
        .first<ShortUrlRow>();

      return row ? mapRow(row) : null;
    },

    async insertClickBatch(events) {
      if (events.length === 0) {
        return;
      }

      const stmt = db.prepare(
        `INSERT INTO click_events (short_url_id, short_code, clicked_at, country, referer, user_agent)
         VALUES (?, ?, ?, ?, ?, ?)`
      );

      await db.batch(
        events.map((event) =>
          stmt.bind(
            event.shortUrlId,
            event.shortCode,
            event.clickedAt,
            event.country,
            event.referer,
            event.userAgent
          )
        )
      );
    },

    async getAnalyticsSummary(shortCode, queryOptions = {}) {
      const days = Math.min(365, Math.max(1, Math.trunc(queryOptions.days ?? 30)));
      const topLimit = Math.min(50, Math.max(1, Math.trunc(queryOptions.topLimit ?? 10)));
      const nowMs = (queryOptions.now ?? Date.now)();
      const sinceIso = new Date(nowMs - days * 86_400_000).toISOString();

      const [totalRow, dailyRows, countryRows, refererRows] = await Promise.all([
        db
          .prepare(`SELECT COUNT(*) AS total FROM click_events WHERE short_code = ?`)
          .bind(shortCode)
          .first<{ total: number }>(),
        db
          .prepare(
            `SELECT substr(clicked_at, 1, 10) AS date, COUNT(*) AS clicks
             FROM click_events
             WHERE short_code = ? AND clicked_at >= ?
             GROUP BY date
             ORDER BY date ASC`
          )
          .bind(shortCode, sinceIso)
          .all<{ date: string; clicks: number }>(),
        db
          .prepare(
            `SELECT COALESCE(country, 'UNKNOWN') AS country, COUNT(*) AS clicks
             FROM click_events
             WHERE short_code = ?
             GROUP BY COALESCE(country, 'UNKNOWN')
             ORDER BY clicks DESC, country ASC
             LIMIT ?`
          )
          .bind(shortCode, topLimit)
          .all<{ country: string; clicks: number }>(),
        db
          .prepare(
            `SELECT COALESCE(referer, 'DIRECT') AS referer, COUNT(*) AS clicks
             FROM click_events
             WHERE short_code = ?
             GROUP BY COALESCE(referer, 'DIRECT')
             ORDER BY clicks DESC, referer ASC
             LIMIT ?`
          )
          .bind(shortCode, topLimit)
          .all<{ referer: string; clicks: number }>(),
      ]);

      return {
        shortCode,
        totalClicks: Number(totalRow?.total ?? 0),
        dailyClicks: (dailyRows.results ?? []).map((r) => ({
          date: r.date,
          clicks: Number(r.clicks),
        })),
        topCountries: (countryRows.results ?? []).map((r) => ({
          country: r.country,
          clicks: Number(r.clicks),
        })),
        topReferers: (refererRows.results ?? []).map((r) => ({
          referer: r.referer,
          clicks: Number(r.clicks),
        })),
      };
    },
  };
}
