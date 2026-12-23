import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('rss', 'web')),
  input_url TEXT NOT NULL,
  feed_url TEXT NOT NULL,
  site_url TEXT,
  icon_url TEXT,
  description TEXT,
  color TEXT NOT NULL,
  refresh_minutes INTEGER NOT NULL DEFAULT 15,
  selectors TEXT,
  etag TEXT,
  last_modified TEXT,
  last_fetched_at TEXT,
  last_error TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  guid TEXT NOT NULL,
  url TEXT,
  title TEXT NOT NULL,
  author TEXT,
  excerpt TEXT,
  feed_content TEXT,
  extracted_content TEXT,
  extraction_state TEXT NOT NULL DEFAULT 'none',
  extraction_error TEXT,
  extracted_at TEXT,
  image_url TEXT,
  published_at TEXT,
  sort_at TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  read_at TEXT,
  bookmarked_at TEXT,
  read_later_at TEXT,
  UNIQUE(source_id, guid)
);

CREATE INDEX IF NOT EXISTS idx_items_sort ON items(sort_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_items_source_sort ON items(source_id, sort_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_items_source_read ON items(source_id, read_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  label TEXT
);
`;

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON;');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  return db;
}

export function getSetting(db: Db, key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(db: Db, key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}
