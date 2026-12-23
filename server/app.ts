import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { streamSSE } from 'hono/streaming';
import type { ItemDTO, SelectorConfig, SourceKind } from '../shared/types';
import {
  checkPassword,
  clearSession,
  clientKey,
  createSession,
  isAuthenticated,
  isSetupRequired,
  LoginThrottle,
  passwordProblem,
  revokeAllSessions,
  setPassword,
} from './auth';
import type { Db } from './db';
import type { EventBus } from './events';
import { FetchError, normalizeUrl, safeFetch } from './http';
import { countsFor, getItem, getSource, globalStats, ITEM_COLUMNS, listSources, mapItem, nextColor } from './queries';
import { sanitizeArticleHtml, stripHtml, truncateText } from './sanitize';
import { discover } from './services/discovery';
import { extractArticle } from './services/extract';
import { parseSelectors, RefreshService } from './services/refresh';

const FILTERS = new Set(['all', 'unread', 'bookmarked', 'readLater']);
const EXTRACTION_RETRY_MS = 10 * 60_000;
const COLOR_RE = /^#[0-9a-f]{6}$/i;

function nowIso(): string {
  return new Date().toISOString();
}

async function readBody(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, any>> {
  try {
    const body = await c.req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not object');
    return body as Record<string, any>;
  } catch {
    throw new HTTPException(400, { message: 'Expected a JSON object body.' });
  }
}

function parseId(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function cleanSelectors(input: unknown): SelectorConfig | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const out: SelectorConfig = {};
  for (const key of ['item', 'title', 'link', 'summary', 'date', 'image'] as const) {
    const value = raw[key];
    if (typeof value === 'string' && value.trim()) out[key] = value.trim().slice(0, 300);
  }
  return Object.keys(out).length ? out : null;
}

function cleanRefreshMinutes(input: unknown, fallback = 15): number {
  const n = Number(input);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(24 * 60, Math.max(5, Math.round(n)));
}

function encodeCursor(sortAt: string, id: number): string {
  return Buffer.from(JSON.stringify([sortAt, id]), 'utf8').toString('base64url');
}

function decodeCursor(raw: string): { sortAt: string; id: number } | null {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || typeof parsed[0] !== 'string' || typeof parsed[1] !== 'number') return null;
    return { sortAt: parsed[0], id: parsed[1] };
  } catch {
    return null;
  }
}

export interface AppDeps {
  db: Db;
  refresh: RefreshService;
  bus: EventBus;
  throttle?: LoginThrottle;
}

export function createApp({ db, refresh, bus, throttle = new LoginThrottle() }: AppDeps): Hono {
  const app = new Hono();

  app.use('/api/*', async (c, next) => {
    const path = c.req.path;
    const isPublicAuth = path === '/api/auth/status' || path === '/api/auth/setup' || path === '/api/auth/login';
    if (!isPublicAuth) {
      if (!isAuthenticated(db, c)) return c.json({ error: 'Not signed in.' }, 401);
      const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method);
      if (mutating && c.req.header('x-requested-with') !== 'malli') {
        return c.json({ error: 'Request blocked: missing X-Requested-With header.' }, 403);
      }
    }
    await next();
  });

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      return c.json({ error: err.message || 'Request failed.' }, err.status);
    }
    if (err instanceof FetchError) return c.json({ error: err.message }, 400);
    console.error('[malli] unhandled error:', err);
    return c.json({ error: 'Something went wrong on the server.' }, 500);
  });

  // ---------- auth ----------

  app.get('/api/auth/status', (c) => {
    return c.json({ setupRequired: isSetupRequired(db), authenticated: isAuthenticated(db, c) });
  });

  app.post('/api/auth/setup', async (c) => {
    if (!isSetupRequired(db)) return c.json({ error: 'This workspace is already set up. Sign in instead.' }, 409);
    const key = clientKey(c);
    if (!throttle.check(key)) return c.json({ error: 'Too many attempts. Try again in a few minutes.' }, 429);
    const body = await readBody(c);
    const problem = passwordProblem(body.password);
    if (problem) return c.json({ error: problem }, 400);
    setPassword(db, body.password);
    createSession(db, c, cleanText(body.label, 60) || 'First device');
    throttle.succeed(key);
    return c.json({ setupRequired: false, authenticated: true });
  });

  app.post('/api/auth/login', async (c) => {
    if (isSetupRequired(db)) return c.json({ error: 'Set up a password first.' }, 400);
    const key = clientKey(c);
    if (!throttle.check(key)) return c.json({ error: 'Too many attempts. Try again in a few minutes.' }, 429);
    const body = await readBody(c);
    if (typeof body.password !== 'string' || !checkPassword(db, body.password)) {
      throttle.fail(key);
      return c.json({ error: 'Incorrect password.' }, 401);
    }
    throttle.succeed(key);
    createSession(db, c, cleanText(body.label, 60) || 'Device');
    return c.json({ setupRequired: false, authenticated: true });
  });

  app.post('/api/auth/logout', (c) => {
    clearSession(db, c);
    return c.json({ ok: true });
  });

  app.post('/api/auth/password', async (c) => {
    const body = await readBody(c);
    if (!isAuthenticated(db, c) || typeof body.current !== 'string' || !checkPassword(db, body.current)) {
      return c.json({ error: 'Current password is incorrect.' }, 401);
    }
    const problem = passwordProblem(body.next);
    if (problem) return c.json({ error: problem }, 400);
    setPassword(db, body.next);
    revokeAllSessions(db);
    createSession(db, c);
    return c.json({ ok: true });
  });

  // ---------- source discovery & CRUD ----------

  app.get('/api/sources', (c) => {
    return c.json({ sources: listSources(db), stats: globalStats(db) });
  });

  app.post('/api/discover', async (c) => {
    const body = await readBody(c);
    if (typeof body.url !== 'string' || !body.url.trim()) return c.json({ error: 'Enter a website or feed URL.' }, 400);
    const mode = body.mode === 'web' ? 'web' : 'auto';
    const selectors = mode === 'web' ? cleanSelectors(body.selectors) : null;
    const result = await discover(body.url, { mode, selectors });
    return c.json(result);
  });

  app.post('/api/sources', async (c) => {
    const body = await readBody(c);
    const kind = body.kind as SourceKind;
    if (kind !== 'rss' && kind !== 'web') return c.json({ error: 'Source kind must be "rss" or "web".' }, 400);
    let inputUrl: string;
    let feedUrl: string;
    try {
      inputUrl = normalizeUrl(String(body.inputUrl ?? body.url ?? body.feedUrl ?? ''));
      feedUrl = normalizeUrl(String(body.feedUrl ?? body.url ?? inputUrl));
    } catch (error) {
      return c.json({ error: (error as Error).message }, 400);
    }
    let siteUrl: string | null = null;
    if (typeof body.siteUrl === 'string' && body.siteUrl.trim()) {
      try {
        siteUrl = normalizeUrl(body.siteUrl);
      } catch {
        siteUrl = null;
      }
    }
    const name = cleanText(body.name, 120) || new URL(siteUrl ?? feedUrl).hostname.replace(/^www\./, '');
    const refreshMinutes = cleanRefreshMinutes(body.refreshMinutes);
    const selectors = kind === 'web' ? cleanSelectors(body.selectors) : null;
    const color = typeof body.color === 'string' && COLOR_RE.test(body.color) ? body.color : nextColor(db);
    const description = cleanText(body.description, 400) || null;
    const iconUrl = typeof body.iconUrl === 'string' && body.iconUrl.trim() ? body.iconUrl.trim().slice(0, 1000) : null;
    const now = nowIso();
    const result = db
      .prepare(
        `INSERT INTO sources (name, kind, input_url, feed_url, site_url, icon_url, description, color, refresh_minutes, selectors, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        name,
        kind,
        inputUrl,
        feedUrl,
        siteUrl,
        iconUrl,
        description,
        color,
        refreshMinutes,
        selectors ? JSON.stringify(selectors) : null,
        now,
        now,
      );
    const id = Number(result.lastInsertRowid);
    const refreshResult = await refresh.refreshSource(id);
    bus.publish({ reason: 'source', sourceId: id, added: refreshResult.added, error: refreshResult.error ?? null });
    return c.json({ source: getSource(db, id), refresh: refreshResult }, 201);
  });

  app.patch('/api/sources/:id', async (c) => {
    const id = parseId(c.req.param('id'));
    if (!id) return c.json({ error: 'Invalid source id.' }, 400);
    const existing = db.prepare('SELECT * FROM sources WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) return c.json({ error: 'Source not found.' }, 404);
    const body = await readBody(c);

    const name = body.name !== undefined ? cleanText(body.name, 120) : existing.name;
    if (!name) return c.json({ error: 'Source name cannot be empty.' }, 400);
    let feedUrl = existing.feed_url as string;
    if (body.feedUrl !== undefined) {
      try {
        feedUrl = normalizeUrl(String(body.feedUrl));
      } catch (error) {
        return c.json({ error: (error as Error).message }, 400);
      }
    }
    let siteUrl = existing.site_url as string | null;
    if (body.siteUrl !== undefined) {
      if (body.siteUrl === null || body.siteUrl === '') siteUrl = null;
      else {
        try {
          siteUrl = normalizeUrl(String(body.siteUrl));
        } catch {
          siteUrl = existing.site_url;
        }
      }
    }
    const refreshMinutes = body.refreshMinutes !== undefined ? cleanRefreshMinutes(body.refreshMinutes, existing.refresh_minutes) : existing.refresh_minutes;
    const active = body.active !== undefined ? (body.active ? 1 : 0) : existing.active;
    const color = typeof body.color === 'string' && COLOR_RE.test(body.color) ? body.color : existing.color;
    let selectors = existing.selectors as string | null;
    if (body.selectors !== undefined && existing.kind === 'web') {
      const cleaned = cleanSelectors(body.selectors);
      selectors = cleaned ? JSON.stringify(cleaned) : null;
    }
    const configChanged = feedUrl !== existing.feed_url || selectors !== existing.selectors;
    db.prepare(
      `UPDATE sources SET name = ?, feed_url = ?, site_url = ?, refresh_minutes = ?, active = ?, color = ?, selectors = ?,
         etag = CASE WHEN ? THEN NULL ELSE etag END, last_modified = CASE WHEN ? THEN NULL ELSE last_modified END,
         last_error = CASE WHEN ? THEN NULL ELSE last_error END, updated_at = ? WHERE id = ?`,
    ).run(
      name,
      feedUrl,
      siteUrl,
      refreshMinutes,
      active,
      color,
      selectors,
      configChanged ? 1 : 0,
      configChanged ? 1 : 0,
      configChanged ? 1 : 0,
      nowIso(),
      id,
    );
    let refreshResult = null;
    if (configChanged) refreshResult = await refresh.refreshSource(id);
    bus.publish({ reason: 'source', sourceId: id, error: refreshResult?.error ?? null });
    return c.json({ source: getSource(db, id), refresh: refreshResult });
  });

  app.delete('/api/sources/:id', (c) => {
    const id = parseId(c.req.param('id'));
    if (!id) return c.json({ error: 'Invalid source id.' }, 400);
    const result = db.prepare('DELETE FROM sources WHERE id = ?').run(id);
    if (result.changes === 0) return c.json({ error: 'Source not found.' }, 404);
    bus.publish({ reason: 'source', sourceId: id });
    return c.json({ ok: true });
  });

  app.post('/api/sources/:id/refresh', async (c) => {
    const id = parseId(c.req.param('id'));
    if (!id) return c.json({ error: 'Invalid source id.' }, 400);
    const source = getSource(db, id);
    if (!source) return c.json({ error: 'Source not found.' }, 404);
    const result = await refresh.refreshSource(id);
    return c.json({ source: getSource(db, id), refresh: result });
  });

  app.post('/api/refresh', async (c) => {
    const results = await refresh.refreshAll();
    return c.json({ results, sources: listSources(db), stats: globalStats(db) });
  });

  // ---------- feed items ----------

  app.get('/api/items', (c) => {
    const rawSource = c.req.query('sourceId');
    let sourceId: number | null = null;
    if (rawSource) {
      sourceId = parseId(rawSource);
      if (!sourceId) return c.json({ error: 'Invalid sourceId.' }, 400);
    }
    const filter = c.req.query('filter') ?? 'all';
    if (!FILTERS.has(filter)) return c.json({ error: 'Invalid filter.' }, 400);
    const limitRaw = Number(c.req.query('limit') ?? 40);
    const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(1, Math.floor(limitRaw))) : 40;

    const where: string[] = [];
    const params: Array<string | number> = [];
    if (sourceId != null) {
      where.push('i.source_id = ?');
      params.push(sourceId);
    }
    const filterClause =
      filter === 'unread'
        ? 'i.read_at IS NULL'
        : filter === 'bookmarked'
          ? 'i.bookmarked_at IS NOT NULL'
          : filter === 'readLater'
            ? 'i.read_later_at IS NOT NULL'
            : null;
    const rawKeep = c.req.query('keepId');
    const keepId = rawKeep ? parseId(rawKeep) : null;
    if (filterClause) {
      if (keepId) {
        where.push(`((${filterClause}) OR i.id = ?)`);
        params.push(keepId);
      } else {
        where.push(filterClause);
      }
    }
    const rawCursor = c.req.query('cursor');
    if (rawCursor) {
      const cursor = decodeCursor(rawCursor);
      if (!cursor) return c.json({ error: 'Invalid cursor.' }, 400);
      where.push('(i.sort_at < ? OR (i.sort_at = ? AND i.id < ?))');
      params.push(cursor.sortAt, cursor.sortAt, cursor.id);
    }
    const sql = `SELECT ${ITEM_COLUMNS}, i.sort_at AS _sortAt FROM items i JOIN sources s ON s.id = i.source_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY i.sort_at DESC, i.id DESC LIMIT ?`;
    const rows = db.prepare(sql).all(...params, limit + 1) as Array<Record<string, unknown>>;
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return c.json({
      items: page.map(mapItem) as ItemDTO[],
      nextCursor: hasMore && last ? encodeCursor(String(last._sortAt), Number(last.id)) : null,
      counts: countsFor(db, sourceId),
    });
  });

  app.post('/api/items/read-all', async (c) => {
    const body = await readBody(c);
    let sourceId: number | null = null;
    if (body.sourceId != null) {
      sourceId = parseId(String(body.sourceId));
      if (!sourceId) return c.json({ error: 'Invalid sourceId.' }, 400);
    }
    const now = nowIso();
    const result =
      sourceId == null
        ? db.prepare('UPDATE items SET read_at = ? WHERE read_at IS NULL').run(now)
        : db.prepare('UPDATE items SET read_at = ? WHERE read_at IS NULL AND source_id = ?').run(now, sourceId);
    return c.json({ marked: Number(result.changes), stats: globalStats(db), sources: listSources(db) });
  });

  app.patch('/api/items/:id', async (c) => {
    const id = parseId(c.req.param('id'));
    if (!id) return c.json({ error: 'Invalid item id.' }, 400);
    const existing = getItem(db, id);
    if (!existing) return c.json({ error: 'Item not found.' }, 404);
    const body = await readBody(c);
    const now = nowIso();
    const updates: string[] = [];
    const params: Array<string | null | number> = [];
    const setFlag = (field: 'read' | 'bookmarked' | 'readLater', column: 'read_at' | 'bookmarked_at' | 'read_later_at', current: string | null) => {
      if (typeof body[field] !== 'boolean') return;
      const next = body[field] ? current ?? now : null;
      if (next !== current) {
        updates.push(`${column} = ?`);
        params.push(next);
      }
    };
    setFlag('read', 'read_at', existing.readAt);
    setFlag('bookmarked', 'bookmarked_at', existing.bookmarkedAt);
    setFlag('readLater', 'read_later_at', existing.readLaterAt);
    if (updates.length > 0) {
      db.prepare(`UPDATE items SET ${updates.join(', ')} WHERE id = ?`).run(...params, id);
    }
    const item = getItem(db, id);
    return c.json({
      item,
      counts: countsFor(db, existing.sourceId),
      stats: globalStats(db),
      source: getSource(db, existing.sourceId),
    });
  });

  app.get('/api/items/:id', async (c) => {
    const id = parseId(c.req.param('id'));
    if (!id) return c.json({ error: 'Invalid item id.' }, 400);
    let item = getItem(db, id);
    if (!item) return c.json({ error: 'Item not found.' }, 404);
    const row = db
      .prepare(
        `SELECT i.url, i.feed_content, i.extracted_content, i.extraction_state, i.extraction_error, i.extracted_at, i.author, i.excerpt, i.image_url,
                s.kind AS sourceKind, s.name AS sourceName
         FROM items i JOIN sources s ON s.id = i.source_id WHERE i.id = ?`,
      )
      .get(id) as Record<string, any>;

    let state: 'none' | 'ok' | 'failed' = row.extraction_state;
    let error: string | null = row.extraction_error ?? null;
    const lastAttempt = row.extracted_at ? Date.parse(row.extracted_at) : 0;
    const retryRequested = c.req.query('retry') === '1';
    const shouldTry =
      state !== 'ok' && Boolean(row.url) && (retryRequested || !lastAttempt || Date.now() - lastAttempt >= EXTRACTION_RETRY_MS);

    if (shouldTry && row.url) {
      const attemptedAt = nowIso();
      try {
        const res = await safeFetch(row.url, { timeoutMs: 12_000, maxBytes: 4 * 1024 * 1024 });
        if (res.status < 200 || res.status >= 300) throw new Error(`The article page returned HTTP ${res.status}.`);
        if (!/html/i.test(res.headers.get('content-type') ?? 'text/html')) throw new Error('The linked page is not an HTML article.');
        const article = extractArticle(res.body, res.finalUrl);
        state = 'ok';
        error = null;
        db.prepare(
          `UPDATE items SET extracted_content = ?, extraction_state = 'ok', extraction_error = NULL, extracted_at = ?,
             author = COALESCE(NULLIF(author, ''), ?), image_url = COALESCE(NULLIF(image_url, ''), ?), excerpt = COALESCE(NULLIF(excerpt, ''), ?) WHERE id = ?`,
        ).run(
          article.contentHtml,
          attemptedAt,
          article.byline,
          article.imageUrl,
          article.excerpt ? truncateText(stripHtml(article.excerpt), 240) : null,
          id,
        );
      } catch (err) {
        state = 'failed';
        error = truncateText((err as Error)?.message ?? 'Could not extract the article.', 300);
        db.prepare("UPDATE items SET extraction_state = 'failed', extraction_error = ?, extracted_at = ? WHERE id = ?").run(error, attemptedAt, id);
      }
      item = getItem(db, id) ?? item;
    }

    const fresh = db.prepare('SELECT feed_content, extracted_content, extraction_state, extraction_error FROM items WHERE id = ?').get(id) as Record<string, any>;
    const hasExtracted = fresh.extraction_state === 'ok' && Boolean(fresh.extracted_content);
    const contentHtml = hasExtracted ? (fresh.extracted_content as string) : (fresh.feed_content as string | null) ?? null;
    const words = contentHtml ? stripHtml(contentHtml).split(/\s+/).filter(Boolean).length : 0;
    return c.json({
      item,
      contentHtml,
      contentSource: hasExtracted ? 'extracted' : contentHtml ? 'feed' : 'none',
      extractionState: fresh.extraction_state,
      extractionError: fresh.extraction_error ?? null,
      readingMinutes: words > 0 ? Math.max(1, Math.ceil(words / 220)) : null,
    });
  });

  // ---------- live updates (SSE) ----------

  app.get('/api/events', (c) => {
    return streamSSE(c, async (stream) => {
      await new Promise<void>((resolve) => {
        let id = 0;
        let closed = false;
        let unsubscribe = () => {};
        let heartbeat: NodeJS.Timeout | undefined;
        const finish = () => {
          if (closed) return;
          closed = true;
          if (heartbeat) clearInterval(heartbeat);
          unsubscribe();
          resolve();
        };
        unsubscribe = bus.subscribe((event) => {
          if (closed) return;
          void stream
            .writeSSE({ event: 'update', data: JSON.stringify(event), id: String(++id) })
            .catch(finish);
        });
        heartbeat = setInterval(() => {
          if (closed) return;
          void stream.writeSSE({ event: 'ping', data: String(Date.now()) }).catch(finish);
        }, 20_000);
        heartbeat.unref?.();
        stream.onAbort(finish);
      });
    });
  });

  return app;
}

export { parseSelectors, sanitizeArticleHtml };
