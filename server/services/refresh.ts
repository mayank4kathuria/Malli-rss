import type { SelectorConfig, SourceKind } from '../../shared/types';
import type { Db } from '../db';
import type { EventBus } from '../events';
import { FetchError, safeFetch } from '../http';
import { truncateText } from '../sanitize';
import { parseFeedContent } from './feeds';
import { scrapeListing } from './scrape';

interface SourceRow {
  id: number;
  name: string;
  kind: SourceKind;
  input_url: string;
  feed_url: string;
  site_url: string | null;
  icon_url: string | null;
  description: string | null;
  refresh_minutes: number;
  selectors: string | null;
  etag: string | null;
  last_modified: string | null;
  last_fetched_at: string | null;
  active: number;
}

interface IncomingItem {
  guid: string;
  url: string | null;
  title: string;
  author: string | null;
  excerpt: string | null;
  feedContent: string | null;
  imageUrl: string | null;
  publishedAt: string | null;
}

export interface RefreshResult {
  sourceId: number;
  name: string;
  added: number;
  updated: number;
  skipped: number;
  notModified?: boolean;
  error?: string;
}

function errorMessage(error: unknown): string {
  if (error instanceof FetchError) return error.message;
  return (error as Error)?.message ?? 'Unknown fetch error';
}

export function parseSelectors(raw: string | null): SelectorConfig | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SelectorConfig;
  } catch {
    return null;
  }
}

export class RefreshService {
  private inFlight = new Map<number, Promise<RefreshResult>>();
  private timer: NodeJS.Timeout | null = null;
  private tickBusy = false;

  constructor(
    private readonly db: Db,
    private readonly bus: EventBus,
  ) {}

  /** Run a refresh now; multiple callers for the same source share one fetch. */
  refreshSource(id: number): Promise<RefreshResult> {
    const running = this.inFlight.get(id);
    if (running) return running;
    const task = this.doRefresh(id).finally(() => this.inFlight.delete(id));
    this.inFlight.set(id, task);
    return task;
  }

  async refreshAll(): Promise<RefreshResult[]> {
    const ids = (this.db.prepare('SELECT id FROM sources WHERE active = 1 ORDER BY id').all() as Array<{ id: number }>).map(
      (row) => Number(row.id),
    );
    return this.runPool(ids, 3);
  }

  private async runPool(ids: number[], concurrency: number): Promise<RefreshResult[]> {
    const results: RefreshResult[] = [];
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, ids.length) }, async () => {
      while (cursor < ids.length) {
        const id = ids[cursor++];
        results.push(await this.refreshSource(id));
      }
    });
    await Promise.all(workers);
    return results;
  }

  private async doRefresh(id: number): Promise<RefreshResult> {
    const row = this.db.prepare('SELECT * FROM sources WHERE id = ?').get(id) as unknown as SourceRow | undefined;
    if (!row) return { sourceId: id, name: '', added: 0, updated: 0, skipped: 0, error: 'Source not found.' };
    const name = row.name;
    const startedAt = new Date().toISOString();
    let added = 0;
    let updated = 0;
    let skipped = 0;
    let error: string | null = null;
    let etag = row.etag;
    let lastModified = row.last_modified;
    let nextFeedUrl = row.feed_url;
    const meta: { siteUrl?: string | null; iconUrl?: string | null; description?: string | null } = {};
    let notModified = false;

    try {
      const items: IncomingItem[] = [];
      if (row.kind === 'rss') {
        const headers: Record<string, string> = {};
        if (row.etag) headers['If-None-Match'] = row.etag;
        if (row.last_modified) headers['If-Modified-Since'] = row.last_modified;
        const res = await safeFetch(row.feed_url, { headers, timeoutMs: 15_000, maxBytes: 5 * 1024 * 1024 });
        if (res.status === 304) {
          notModified = true;
        } else {
          if (res.status < 200 || res.status >= 300) throw new Error(`Feed returned HTTP ${res.status}.`);
          const feed = parseFeedContent(res.body, res.finalUrl);
          etag = res.headers.get('etag');
          lastModified = res.headers.get('last-modified');
          nextFeedUrl = res.finalUrl;
          meta.siteUrl = feed.siteUrl;
          meta.iconUrl = feed.iconUrl;
          meta.description = feed.description;
          for (const item of feed.items) {
            items.push({
              guid: item.guid,
              url: item.url,
              title: item.title,
              author: item.author,
              excerpt: item.excerpt,
              feedContent: item.feedContent,
              imageUrl: item.imageUrl,
              publishedAt: item.publishedAt,
            });
          }
        }
      } else {
        const res = await safeFetch(row.feed_url, { timeoutMs: 15_000, maxBytes: 5 * 1024 * 1024 });
        if (res.status < 200 || res.status >= 300) throw new Error(`Page returned HTTP ${res.status}.`);
        const selectors = parseSelectors(row.selectors);
        const scraped = scrapeListing(res.body, res.finalUrl, selectors);
        if (scraped.items.length === 0) {
          throw new Error(
            selectors
              ? 'No articles matched this source’s CSS selectors. Edit the source to fix them.'
              : 'No article links were detected on this page. Edit the source to add CSS selectors.',
          );
        }
        nextFeedUrl = res.finalUrl;
        meta.iconUrl = scraped.iconUrl;
        meta.description = scraped.description;
        for (const item of scraped.items) {
          items.push({
            guid: item.url,
            url: item.url,
            title: item.title,
            author: null,
            excerpt: item.excerpt,
            feedContent: null,
            imageUrl: item.imageUrl,
            publishedAt: item.publishedAt,
          });
        }
      }

      if (items.length > 0) {
        this.db.exec('BEGIN IMMEDIATE');
        try {
          for (const item of items) {
            const outcome = this.upsertItem(row.id, item, startedAt);
            if (outcome === 'added') added++;
            else if (outcome === 'updated') updated++;
            else skipped++;
          }
          this.db.exec('COMMIT');
        } catch (error) {
          this.db.exec('ROLLBACK');
          throw error;
        }
      }

      const stillExists = this.db.prepare('SELECT id FROM sources WHERE id = ?').get(id);
      if (!stillExists) return { sourceId: id, name, added: 0, updated: 0, skipped: 0, error: 'Source was deleted.' };
      this.db
        .prepare(
          `UPDATE sources SET
             last_fetched_at = ?, last_error = NULL, etag = ?, last_modified = ?, feed_url = ?,
             site_url = COALESCE(site_url, ?), icon_url = COALESCE(icon_url, ?), description = COALESCE(description, ?)
           WHERE id = ?`,
        )
        .run(
          startedAt,
          etag,
          lastModified,
          nextFeedUrl,
          meta.siteUrl ?? null,
          meta.iconUrl ?? null,
          meta.description ?? null,
          id,
        );
    } catch (err) {
      error = truncateText(errorMessage(err), 500);
      const stillExists = this.db.prepare('SELECT id FROM sources WHERE id = ?').get(id);
      if (stillExists) {
        this.db.prepare('UPDATE sources SET last_fetched_at = ?, last_error = ? WHERE id = ?').run(startedAt, error, id);
      }
    }

    this.bus.publish({ reason: 'refresh', sourceId: id, added, error });
    return { sourceId: id, name, added, updated, skipped, notModified, ...(error ? { error } : {}) };
  }

  private upsertItem(sourceId: number, item: IncomingItem, now: string): 'added' | 'updated' | 'skipped' {
    const existing = this.db
      .prepare(
        `SELECT id, guid, url, title, author, excerpt, feed_content, image_url, published_at, sort_at
         FROM items WHERE source_id = ? AND (guid = ? OR (url IS NOT NULL AND url = ?)) LIMIT 1`,
      )
      .get(sourceId, item.guid, item.url) as Record<string, any> | undefined;

    if (existing) {
      const next = {
        guid: item.guid,
        url: item.url ?? existing.url,
        title: item.title,
        author: item.author ?? existing.author,
        excerpt: item.excerpt ?? existing.excerpt,
        feedContent: item.feedContent ?? existing.feed_content,
        imageUrl: item.imageUrl ?? existing.image_url,
        publishedAt: item.publishedAt ?? existing.published_at,
      };
      const changed =
        next.guid !== existing.guid ||
        next.url !== existing.url ||
        next.title !== existing.title ||
        next.author !== existing.author ||
        next.excerpt !== existing.excerpt ||
        next.feedContent !== existing.feed_content ||
        next.imageUrl !== existing.image_url ||
        next.publishedAt !== existing.published_at;
      if (!changed) return 'skipped';
      const sortAt = next.publishedAt ?? existing.sort_at;
      this.db
        .prepare(
          `UPDATE items SET guid = ?, url = ?, title = ?, author = ?, excerpt = ?, feed_content = ?, image_url = ?, published_at = ?, sort_at = ? WHERE id = ?`,
        )
        .run(
          next.guid,
          next.url,
          next.title,
          next.author,
          next.excerpt,
          next.feedContent,
          next.imageUrl,
          next.publishedAt,
          sortAt,
          existing.id,
        );
      return 'updated';
    }

    const publishedAt = item.publishedAt ?? null;
    const sortAt = publishedAt ?? now;
    this.db
      .prepare(
        `INSERT INTO items (source_id, guid, url, title, author, excerpt, feed_content, image_url, published_at, sort_at, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        sourceId,
        item.guid,
        item.url,
        item.title,
        item.author,
        item.excerpt,
        item.feedContent,
        item.imageUrl,
        publishedAt,
        sortAt,
        now,
      );
    return 'added';
  }

  /** Start refreshing due sources in the background. */
  start(intervalMs = 25_000): void {
    if (this.timer) return;
    const run = () => {
      if (this.tickBusy) return;
      this.tickBusy = true;
      this.tick()
        .catch(() => undefined)
        .finally(() => {
          this.tickBusy = false;
        });
    };
    this.timer = setInterval(run, intervalMs);
    this.timer.unref?.();
    setTimeout(run, 800).unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Refresh sources whose interval has elapsed (at most four at a time). */
  async tick(now = Date.now()): Promise<number> {
    const rows = this.db
      .prepare('SELECT id, refresh_minutes, last_fetched_at FROM sources WHERE active = 1 ORDER BY last_fetched_at ASC')
      .all() as Array<{ id: number; refresh_minutes: number; last_fetched_at: string | null }>;
    const due = rows
      .filter((row) => {
        if (!row.last_fetched_at) return true;
        const last = Date.parse(row.last_fetched_at);
        return Number.isNaN(last) || now - last >= Math.max(1, Number(row.refresh_minutes)) * 60_000;
      })
      .slice(0, 4)
      .map((row) => Number(row.id));
    if (due.length === 0) return 0;
    await this.runPool(due, 4);
    return due.length;
  }
}
