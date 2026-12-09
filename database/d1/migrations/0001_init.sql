-- Cloudflare D1 (SQLite) initial schema for URL Shortener
CREATE TABLE IF NOT EXISTS short_urls (
  id INTEGER PRIMARY KEY,
  short_code TEXT NOT NULL UNIQUE,
  original_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED')),
  owner_id TEXT,
  expires_at TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_short_urls_active_code
  ON short_urls (short_code)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS click_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  short_url_id INTEGER NOT NULL,
  short_code TEXT NOT NULL,
  clicked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  country TEXT,
  referer TEXT,
  user_agent TEXT,
  FOREIGN KEY (short_url_id) REFERENCES short_urls(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_click_events_short_url_id_clicked_at
  ON click_events (short_url_id, clicked_at DESC);

CREATE INDEX IF NOT EXISTS idx_click_events_short_code_clicked_at
  ON click_events (short_code, clicked_at DESC);
