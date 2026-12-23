import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { createApp } from '../server/app';
import { openDb, type Db } from '../server/db';
import { EventBus } from '../server/events';
import { RefreshService } from '../server/services/refresh';
import { sanitizeArticleHtml } from '../server/sanitize';
import { startFixtureServer, type FixtureServer } from './fixtures';

process.env.ALLOW_PRIVATE_FETCH = '1';

interface Harness {
  db: Db;
  app: Hono;
  refresh: RefreshService;
  bus: EventBus;
}

function harness(): Harness {
  const db = openDb(':memory:');
  const bus = new EventBus();
  const refresh = new RefreshService(db, bus);
  const app = createApp({ db, refresh, bus });
  return { db, app, refresh, bus };
}

class Client {
  cookie = '';
  constructor(private app: Hono) {}

  private async raw(path: string, method = 'GET', body?: unknown, opts: { header?: boolean } = {}) {
    const headers: Record<string, string> = {};
    if (this.cookie) headers.Cookie = this.cookie;
    if (method !== 'GET' && opts.header !== false) {
      headers['X-Requested-With'] = 'malli';
      headers['Content-Type'] = 'application/json';
    }
    const res = await this.app.request(`http://localhost${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const match = /malli_session=[^;]+/.exec(setCookie);
      if (match) this.cookie = match[0];
    }
    return res;
  }

  async get<T = any>(path: string): Promise<{ status: number; data: T }> {
    const res = await this.raw(path);
    return { status: res.status, data: (await res.json()) as T };
  }

  async post<T = any>(path: string, body: unknown = {}, opts?: { header?: boolean }): Promise<{ status: number; data: T }> {
    const res = await this.raw(path, 'POST', body, opts);
    return { status: res.status, data: (await res.json()) as T };
  }

  async patch<T = any>(path: string, body: unknown = {}): Promise<{ status: number; data: T }> {
    const res = await this.raw(path, 'PATCH', body);
    return { status: res.status, data: (await res.json()) as T };
  }

  async delete<T = any>(path: string): Promise<{ status: number; data: T }> {
    const res = await this.raw(path, 'DELETE');
    return { status: res.status, data: (await res.json()) as T };
  }

  async setup(app: Hono, password = 'correct-horse-battery'): Promise<void> {
    this.app = app;
    const res = await this.post('/api/auth/setup', { password });
    if (res.status !== 200) throw new Error(`setup failed: ${JSON.stringify(res.data)}`);
  }
}

async function createFeedSource(client: Client, base: string, kindInput = 'blog/') {
  const discovered = await client.post('/api/discover', { url: `${base}/${kindInput}` });
  expect(discovered.status).toBe(200);
  const preview = discovered.data;
  const created = await client.post('/api/sources', {
    kind: preview.kind,
    inputUrl: preview.inputUrl,
    feedUrl: preview.feedUrl,
    siteUrl: preview.siteUrl,
    name: preview.name,
    description: preview.description,
    iconUrl: preview.iconUrl,
    refreshMinutes: 15,
    selectors: preview.selectors,
  });
  expect(created.status).toBe(201);
  return { preview, created: created.data as { source: any; refresh: any } };
}

describe('Malli API', () => {
  let fixture: FixtureServer;

  beforeAll(async () => {
    fixture = await startFixtureServer();
  });

  afterAll(async () => {
    await fixture.close();
  });

  it('requires setup, signs in with cookies and guards writes with the custom header', async () => {
    const { app } = harness();
    const anon = new Client(app);
    expect((await anon.get('/api/auth/status')).data).toEqual({ setupRequired: true, authenticated: false });
    expect((await anon.get('/api/sources')).status).toBe(401);

    expect((await anon.post('/api/auth/setup', { password: 'short' })).status).toBe(400);
    const setup = await anon.post('/api/auth/setup', { password: 'correct-horse-battery' });
    expect(setup.status).toBe(200);
    expect(setup.data).toEqual({ setupRequired: false, authenticated: true });
    expect(anon.cookie).toMatch(/^malli_session=/);

    expect((await anon.post('/api/auth/setup', { password: 'another-long-password' })).status).toBe(409);
    expect((await anon.get('/api/sources')).status).toBe(200);

    const noHeader = await anon.post('/api/refresh', {}, { header: false });
    expect(noHeader.status).toBe(403);

    const other = new Client(app);
    expect((await other.get('/api/sources')).status).toBe(401);
    expect((await other.post('/api/auth/login', { password: 'wrong-password' })).status).toBe(401);
    expect((await other.post('/api/auth/login', { password: 'correct-horse-battery' })).status).toBe(200);
    expect((await other.get('/api/sources')).status).toBe(200);

    // Changing password revokes old sessions and issues a fresh one for the caller.
    const oldCookie = other.cookie;
    expect((await other.post('/api/auth/password', { current: 'nope', next: 'new-password-123' })).status).toBe(401);
    expect((await other.post('/api/auth/password', { current: 'correct-horse-battery', next: 'new-password-123' })).status).toBe(200);
    expect(other.cookie).not.toBe(oldCookie);
    const stale = new Client(app);
    stale.cookie = oldCookie;
    expect((await stale.get('/api/sources')).status).toBe(401);
    expect((await other.post('/api/auth/logout')).status).toBe(200);
    expect((await other.get('/api/sources')).status).toBe(401);
  });

  it('discovers RSS, Atom and JSON feeds automatically', async () => {
    const { app } = harness();
    const client = new Client(app);
    await client.setup(app);

    const viaHtml = await client.post('/api/discover', { url: `${fixture.base}/blog/` });
    expect(viaHtml.status).toBe(200);
    expect(viaHtml.data).toMatchObject({ kind: 'rss', format: 'rss', name: 'Fixture Journal', feedUrl: `${fixture.base}/feed.xml` });
    expect(viaHtml.data.items).toHaveLength(3);
    expect(viaHtml.data.items[0].url).toBe(`${fixture.base}/articles/full-story`);
    expect(viaHtml.data.items[0].excerpt).toContain('short feed summary');

    const atom = await client.post('/api/discover', { url: `${fixture.base}/atom.xml` });
    expect(atom.data).toMatchObject({ kind: 'rss', format: 'atom', name: 'Atom Fixture' });
    expect(atom.data.items).toHaveLength(2);
    expect(atom.data.items[0].title).toBe('Atom entry one');

    const json = await client.post('/api/discover', { url: `${fixture.base}/json-feed.json` });
    expect(json.data).toMatchObject({ kind: 'rss', format: 'json', name: 'JSON Fixture' });
    expect(json.data.items).toHaveLength(2);
    expect(json.data.items[0].imageUrl).toBe(`${fixture.base}/images/json.jpg`);

    const bad = await client.post('/api/discover', { url: 'not a url at all' });
    expect(bad.status).toBe(400);
    expect(bad.data.error).toBeTruthy();
  });

  it('detects a web source when no feed exists, supports selectors, and previews errors clearly', async () => {
    const { app } = harness();
    const client = new Client(app);
    await client.setup(app);

    const plain = await client.post('/api/discover', { url: `${fixture.plainBase}/plain/` });
    expect(plain.status).toBe(200);
    expect(plain.data.kind).toBe('web');
    expect(plain.data.format).toBeNull();
    expect(plain.data.warning).toMatch(/No RSS feed was found/);
    expect(plain.data.items.length).toBeGreaterThanOrEqual(3);
    expect(plain.data.items[0].url).toBe(`${fixture.plainBase}/articles/plain-one`);
    expect(plain.data.items[0].imageUrl).toBe(`${fixture.plainBase}/images/plain-one.jpg`);
    expect(plain.data.iconUrl).toBe(`${fixture.plainBase}/favicon.ico`);

    const customSelectors = {
      item: '.post',
      title: '.headline',
      link: 'a.permalink',
      summary: '.blurb',
      date: 'time',
      image: '.thumb',
    };
    const custom = await client.post('/api/discover', { url: `${fixture.customBase}/custom/`, mode: 'web', selectors: customSelectors });
    expect(custom.status).toBe(200);
    expect(custom.data.items).toHaveLength(2);
    expect(custom.data.items[0]).toMatchObject({
      title: 'Oddly marked up article number one',
      excerpt: 'A summary hidden inside an unusual class name.',
      imageUrl: `${fixture.customBase}/images/odd-one.jpg`,
    });

    const broken = await client.post('/api/discover', { url: `${fixture.customBase}/custom/`, mode: 'web', selectors: { item: '.does-not-exist' } });
    expect(broken.status).toBe(200);
    expect(broken.data.items).toEqual([]);
    expect(broken.data.warning).toMatch(/did not find any articles/);

    const unreachable = await client.post('/api/discover', { url: `${fixture.base}/missing-page` });
    expect(unreachable.status).toBe(400);
    expect(unreachable.data.error).toContain('404');
  });

  it('adds an RSS source, deduplicates refreshes, paginates, filters, updates flags and deletes', async () => {
    const { app } = harness();
    const client = new Client(app);
    await client.setup(app);
    fixture.state.extraRssItem = false;

    const { created } = await createFeedSource(client, fixture.base, 'blog/');
    const id = created.source.id as number;
    expect(created.source.name).toBe('Fixture Journal');
    expect(created.refresh).toMatchObject({ added: 3, updated: 0, skipped: 0 });
    expect(created.source.unreadCount).toBe(3);
    expect(created.source.itemCount).toBe(3);

    let sources = await client.get('/api/sources');
    expect(sources.data.stats).toMatchObject({ all: 3, unread: 3, read: 0, bookmarked: 0, readLater: 0, sources: 1 });

    let again = await client.post(`/api/sources/${id}/refresh`);
    expect(again.status).toBe(200);
    expect(again.data.refresh).toMatchObject({ added: 0, updated: 0, skipped: 3 });

    fixture.state.extraRssItem = true;
    const newer = await client.post(`/api/sources/${id}/refresh`);
    expect(newer.data.refresh).toMatchObject({ added: 1, skipped: 3 });
    expect((await client.post(`/api/sources/${id}/refresh`)).data.refresh).toMatchObject({ added: 0, skipped: 4 });

    // Pagination
    const page1 = await client.get(`/api/items?sourceId=${id}&filter=all&limit=2`);
    expect(page1.data.items).toHaveLength(2);
    expect(page1.data.nextCursor).toBeTruthy();
    expect(page1.data.counts).toMatchObject({ all: 4, unread: 4, bookmarked: 0, readLater: 0 });
    const page2 = await client.get(`/api/items?sourceId=${id}&filter=all&limit=2&cursor=${encodeURIComponent(page1.data.nextCursor)}`);
    expect(page2.data.items).toHaveLength(2);
    expect(page2.data.nextCursor).toBeNull();
    const ids = new Set([...page1.data.items, ...page2.data.items].map((item: any) => item.id));
    expect(ids.size).toBe(4);
    expect((await client.get(`/api/items?sourceId=${id}&cursor=garbage`)).status).toBe(400);

    // State changes + filters + keepId sticky item
    const target = page1.data.items[0];
    const read = await client.patch(`/api/items/${target.id}`, { read: true });
    expect(read.status).toBe(200);
    expect(read.data.item.readAt).toBeTruthy();
    expect(read.data.counts.unread).toBe(3);
    expect(read.data.source.unreadCount).toBe(3);
    expect(read.data.stats.unread).toBe(3);
    const unread = await client.get(`/api/items?sourceId=${id}&filter=unread&limit=10`);
    expect(unread.data.items.map((item: any) => item.id)).not.toContain(target.id);
    const kept = await client.get(`/api/items?sourceId=${id}&filter=unread&limit=10&keepId=${target.id}`);
    expect(kept.data.items.map((item: any) => item.id)).toContain(target.id);
    expect(kept.data.counts.unread).toBe(3);

    await client.patch(`/api/items/${target.id}`, { bookmarked: true, readLater: true });
    expect((await client.get(`/api/items?sourceId=${id}&filter=bookmarked`)).data.items.map((item: any) => item.id)).toEqual([target.id]);
    expect((await client.get(`/api/items?sourceId=${id}&filter=readLater`)).data.items).toHaveLength(1);
    const flagsOff = await client.patch(`/api/items/${target.id}`, { bookmarked: false, readLater: false, read: false });
    expect(flagsOff.data.item).toMatchObject({ bookmarkedAt: null, readLaterAt: null, readAt: null });
    expect((await client.get(`/api/items?sourceId=${id}&filter=bookmarked`)).data.items).toHaveLength(0);

    const marked = await client.post('/api/items/read-all', { sourceId: id });
    expect(marked.data.marked).toBe(4);
    expect(marked.data.sources[0].unreadCount).toBe(0);
    expect(marked.data.stats.unread).toBe(0);
    expect((await client.get(`/api/items?sourceId=${id}&filter=unread`)).data.items).toHaveLength(0);

    // Edit settings, pause, and confirm paused sources are skipped by refresh-all.
    const edited = await client.patch(`/api/sources/${id}`, { name: 'Journal Renamed', refreshMinutes: 30, active: false });
    expect(edited.status).toBe(200);
    expect(edited.data.source).toMatchObject({ name: 'Journal Renamed', refreshMinutes: 30, active: false });
    expect((await client.post('/api/refresh')).data.results).toHaveLength(0);
    const resumed = await client.patch(`/api/sources/${id}`, { active: true });
    expect(resumed.status).toBe(200);
    expect(resumed.data.source.active).toBe(true);
    expect((await client.patch(`/api/sources/${id}`, { name: '   ' })).status).toBe(400);

    // Delete cascades to items.
    expect((await client.delete(`/api/sources/${id}`)).status).toBe(200);
    expect((await client.get('/api/sources')).data.sources).toHaveLength(0);
    expect((await client.get('/api/items?filter=all')).data).toMatchObject({ items: [], counts: { all: 0, unread: 0 } });
    expect((await client.get(`/api/items/${target.id}`)).status).toBe(404);
    expect((await client.delete(`/api/sources/${id}`)).status).toBe(404);
  });

  it('watches a no-RSS website, scrapes new articles, stores selectors and reports broken selectors', async () => {
    const { app } = harness();
    const client = new Client(app);
    await client.setup(app);
    fixture.state.extraWebItem = false;

    const { created } = await createFeedSource(client, fixture.plainBase, 'plain/');
    const id = created.source.id as number;
    expect(created.source.kind).toBe('web');
    expect(created.refresh.added).toBeGreaterThanOrEqual(3);
    expect(created.source.lastError).toBeNull();

    fixture.state.extraWebItem = true;
    const refreshed = await client.post(`/api/sources/${id}/refresh`);
    expect(refreshed.data.refresh.error).toBeUndefined();
    expect(refreshed.data.refresh.added).toBe(1);
    expect(refreshed.data.source.itemCount).toBeGreaterThanOrEqual(4);
    expect((await client.post(`/api/sources/${id}/refresh`)).data.refresh.added).toBe(0);

    const items = await client.get(`/api/items?sourceId=${id}&filter=all&limit=20`);
    const fresh = items.data.items.find((item: any) => item.title.includes('freshly published'));
    expect(fresh).toBeTruthy();
    expect(fresh.url).toBe(`${fixture.plainBase}/articles/web-fresh`);

    // Full-text extraction works for web-source items and is cached.
    const before = fixture.state.hits['/articles/plain-one'] ?? 0;
    const article = await client.get(`/api/items/${fresh.id}`);
    expect(article.status).toBe(200);
    expect(article.data.contentSource).toBe('extracted');
    expect(article.data.contentHtml).toContain('This is a full article about');
    expect(article.data.extractionState).toBe('ok');
    expect((await client.get(`/api/items/${fresh.id}`)).data.contentHtml).toBe(article.data.contentHtml);
    expect(fixture.state.hits['/articles/web-fresh']).toBe(1);
    expect(before).toBe(0);

    // Bad selectors: save succeeds but reports the fetch error on the source.
    const broken = await client.patch(`/api/sources/${id}`, { selectors: { item: '.nothing-here' } });
    expect(broken.status).toBe(200);
    expect(broken.data.refresh.error).toMatch(/No articles matched/);
    expect(broken.data.source.lastError).toMatch(/No articles matched/);
    expect(broken.data.source.selectors).toEqual({ item: '.nothing-here' });

    // Fixing selectors clears the error and stores them.
    const custom = { item: '.post', title: '.headline', link: 'a.permalink', summary: '.blurb', date: 'time', image: '.thumb' };
    const fixed = await client.patch(`/api/sources/${id}`, { feedUrl: `${fixture.customBase}/custom/`, selectors: custom });
    expect(fixed.status).toBe(200);
    expect(fixed.data.refresh.error).toBeUndefined();
    expect(fixed.data.source.lastError).toBeNull();
    expect(fixed.data.source.selectors).toEqual(custom);
    const customItems = await client.get(`/api/items?sourceId=${id}&filter=all&limit=30`);
    expect(customItems.data.items.some((item: any) => item.title === 'Oddly marked up article number one')).toBe(true);
  });

  it('extracts full articles from feed items, caches them, and falls back to feed content on failure', async () => {
    const { app, db } = harness();
    const client = new Client(app);
    await client.setup(app);
    fixture.state.extraRssItem = false;

    const { created } = await createFeedSource(client, fixture.base, 'blog/');
    const id = created.source.id as number;
    const items = await client.get(`/api/items?sourceId=${id}&filter=all&limit=10`);
    const story = items.data.items.find((item: any) => item.title === 'Local-first reading, explained');
    expect(story).toBeTruthy();

    const before = fixture.state.hits['/articles/full-story'] ?? 0;
    const article = await client.get(`/api/items/${story.id}`);
    expect(article.status).toBe(200);
    expect(article.data.contentSource).toBe('extracted');
    expect(article.data.item.title).toBe('Local-first reading, explained');
    expect(article.data.contentHtml).toContain('Local-first software keeps your reading history');
    expect(article.data.contentHtml).not.toContain('<script');
    expect(article.data.readingMinutes).toBeGreaterThanOrEqual(1);
    expect(fixture.state.hits['/articles/full-story']).toBe(before + 1);

    const cached = await client.get(`/api/items/${story.id}`);
    expect(cached.data.contentHtml).toBe(article.data.contentHtml);
    expect(fixture.state.hits['/articles/full-story']).toBe(before + 1);

    // A broken link with feed content falls back to the feed's version.
    const now = new Date().toISOString();
    const inserted = db
      .prepare(
        `INSERT INTO items (source_id, guid, url, title, excerpt, feed_content, published_at, sort_at, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, 'broken-guid', `${fixture.base}/articles/missing`, 'A story whose page is gone', 'Feed summary', '<p>Feed-only body text that is still useful to the reader.</p>', now, now, now);
    const brokenId = Number(inserted.lastInsertRowid);
    const fallback = await client.get(`/api/items/${brokenId}`);
    expect(fallback.status).toBe(200);
    expect(fallback.data.contentSource).toBe('feed');
    expect(fallback.data.extractionState).toBe('failed');
    expect(fallback.data.extractionError).toContain('404');
    expect(fallback.data.contentHtml).toContain('Feed-only body text');
    const retry = await client.get(`/api/items/${brokenId}?retry=1`);
    expect(retry.data.extractionState).toBe('failed');
  });

  it('sanitizes article HTML and resolves relative URLs', () => {
    const dirty = `
      <p onclick="steal()">Hello <a href="/relative">relative link</a> <a href="javascript:alert(1)">bad link</a></p>
      <script>alert('xss')</script><iframe src="https://evil.example"></iframe>
      <img src="/photo.jpg" onerror="alert(1)" width="640" height="420" data-src="/lazy.jpg">
      <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="1" height="1">
      <a href="  /another ">spaced</a>
      <div style="position:fixed">styled</div>
    `;
    const clean = sanitizeArticleHtml(dirty, 'https://example.com/posts/one');
    expect(clean).toContain('Hello');
    expect(clean).toContain('href="https://example.com/relative"');
    expect(clean).toContain('src="https://example.com/photo.jpg"');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('javascript:');
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('position:fixed');
    expect(clean).not.toContain('data:image');
    expect(clean).not.toContain('width="1"');
    expect(clean).toContain('target="_blank"');
    expect(clean).toContain('rel="noopener noreferrer nofollow"');
  });
});
