import type { Counts, ItemDTO, SelectorConfig, SourceDTO, SourceKind, Stats } from '../shared/types';
import type { Db } from './db';

export const ITEM_COLUMNS = `
  i.id AS id, i.source_id AS sourceId, s.name AS sourceName, s.color AS sourceColor, s.icon_url AS sourceIconUrl,
  i.guid AS guid, i.url AS url, i.title AS title, i.author AS author, i.excerpt AS excerpt,
  i.image_url AS imageUrl, i.published_at AS publishedAt, i.fetched_at AS fetchedAt,
  i.read_at AS readAt, i.bookmarked_at AS bookmarkedAt, i.read_later_at AS readLaterAt,
  i.extraction_state AS extractionState
`;

interface SourceRow {
  id: number;
  name: string;
  kind: SourceKind;
  inputUrl: string;
  feedUrl: string;
  siteUrl: string | null;
  iconUrl: string | null;
  description: string | null;
  color: string;
  refreshMinutes: number;
  selectors: string | null;
  lastFetchedAt: string | null;
  lastError: string | null;
  active: number;
  createdAt: string;
  updatedAt: string;
  unreadCount: number;
  itemCount: number;
}

export const SOURCE_COLUMNS = `
  s.id AS id, s.name AS name, s.kind AS kind, s.input_url AS inputUrl, s.feed_url AS feedUrl,
  s.site_url AS siteUrl, s.icon_url AS iconUrl, s.description AS description, s.color AS color,
  s.refresh_minutes AS refreshMinutes, s.selectors AS selectors, s.last_fetched_at AS lastFetchedAt,
  s.last_error AS lastError, s.active AS active, s.created_at AS createdAt, s.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM items i WHERE i.source_id = s.id AND i.read_at IS NULL) AS unreadCount,
  (SELECT COUNT(*) FROM items i WHERE i.source_id = s.id) AS itemCount
`;

export function mapSource(row: SourceRow): SourceDTO {
  let selectors: SelectorConfig | null = null;
  if (row.selectors) {
    try {
      selectors = JSON.parse(row.selectors) as SelectorConfig;
    } catch {
      selectors = null;
    }
  }
  return {
    id: Number(row.id),
    name: row.name,
    kind: row.kind,
    inputUrl: row.inputUrl,
    feedUrl: row.feedUrl,
    siteUrl: row.siteUrl,
    iconUrl: row.iconUrl,
    description: row.description,
    color: row.color,
    refreshMinutes: Number(row.refreshMinutes),
    selectors,
    lastFetchedAt: row.lastFetchedAt,
    lastError: row.lastError,
    active: Boolean(row.active),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    unreadCount: Number(row.unreadCount),
    itemCount: Number(row.itemCount),
  };
}

export function listSources(db: Db): SourceDTO[] {
  const rows = db.prepare(`SELECT ${SOURCE_COLUMNS} FROM sources s ORDER BY s.created_at ASC, s.id ASC`).all() as unknown as SourceRow[];
  return rows.map(mapSource);
}

export function getSource(db: Db, id: number): SourceDTO | null {
  const row = db.prepare(`SELECT ${SOURCE_COLUMNS} FROM sources s WHERE s.id = ?`).get(id) as unknown as SourceRow | undefined;
  return row ? mapSource(row) : null;
}

export function mapItem(row: Record<string, unknown>): ItemDTO {
  return {
    id: Number(row.id),
    sourceId: Number(row.sourceId),
    sourceName: String(row.sourceName),
    sourceColor: String(row.sourceColor),
    sourceIconUrl: (row.sourceIconUrl as string | null) ?? null,
    guid: String(row.guid),
    url: (row.url as string | null) ?? null,
    title: String(row.title),
    author: (row.author as string | null) ?? null,
    excerpt: (row.excerpt as string | null) ?? null,
    imageUrl: (row.imageUrl as string | null) ?? null,
    publishedAt: (row.publishedAt as string | null) ?? null,
    fetchedAt: String(row.fetchedAt),
    readAt: (row.readAt as string | null) ?? null,
    bookmarkedAt: (row.bookmarkedAt as string | null) ?? null,
    readLaterAt: (row.readLaterAt as string | null) ?? null,
    extractionState: (row.extractionState as ItemDTO['extractionState']) ?? 'none',
  };
}

export function getItem(db: Db, id: number): ItemDTO | null {
  const row = db
    .prepare(`SELECT ${ITEM_COLUMNS} FROM items i JOIN sources s ON s.id = i.source_id WHERE i.id = ?`)
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapItem(row) : null;
}

export function countsFor(db: Db, sourceId: number | null): Counts {
  const where = sourceId == null ? '' : 'WHERE source_id = ?';
  const params = sourceId == null ? [] : [sourceId];
  const row = db
    .prepare(
      `SELECT
        COUNT(*) AS allCount,
        COALESCE(SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END), 0) AS unread,
        COALESCE(SUM(CASE WHEN read_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS readCount,
        COALESCE(SUM(CASE WHEN bookmarked_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS bookmarked,
        COALESCE(SUM(CASE WHEN read_later_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS readLater
      FROM items ${where}`,
    )
    .get(...params) as Record<string, unknown>;
  return {
    all: Number(row.allCount),
    unread: Number(row.unread),
    read: Number(row.readCount),
    bookmarked: Number(row.bookmarked),
    readLater: Number(row.readLater),
  };
}

export function globalStats(db: Db): Stats {
  const counts = countsFor(db, null);
  const row = db.prepare('SELECT COUNT(*) AS n FROM sources').get() as { n: number };
  return { ...counts, sources: Number(row.n) };
}

export const PALETTE = ['#6d7cff', '#ff7a66', '#39c6a4', '#f2b84b', '#c084fc', '#4cc3f7', '#f472b6', '#a3e635'];

export function nextColor(db: Db): string {
  const row = db.prepare('SELECT COUNT(*) AS n FROM sources').get() as { n: number };
  return PALETTE[Number(row.n) % PALETTE.length];
}
