import * as cheerio from 'cheerio';
import type { DiscoverResult, PreviewItem, SelectorConfig } from '../../shared/types';
import { FetchError, normalizeUrl, resolveUrl, safeFetch } from '../http';
import type { NormalizedFeed } from './feeds';
import { parseFeedContent } from './feeds';
import { scrapeListing } from './scrape';

const FEED_PATHS = [
  '/feed',
  '/feed/',
  '/rss',
  '/rss.xml',
  '/atom.xml',
  '/feed.xml',
  '/index.xml',
  '/feeds/posts/default',
  '/feed.json',
  '/blog/feed',
  '/rss/',
];

function tryParseFeed(body: string, feedUrl: string): NormalizedFeed | null {
  if (!body || body.length < 20) return null;
  try {
    const feed = parseFeedContent(body, feedUrl);
    if (!feed.format) return null;
    return feed;
  } catch {
    return null;
  }
}

function previewItems(feed: NormalizedFeed, limit = 8): PreviewItem[] {
  return feed.items.slice(0, limit).map((item) => ({
    title: item.title,
    url: item.url ?? item.guid,
    publishedAt: item.publishedAt,
    excerpt: item.excerpt,
    imageUrl: item.imageUrl,
  }));
}

function toFeedResult(feed: NormalizedFeed, inputUrl: string, feedUrl: string, pageUrl?: string): DiscoverResult {
  const siteUrl = feed.siteUrl ?? (pageUrl ? new URL(pageUrl).origin + '/' : new URL(feedUrl).origin + '/');
  const iconUrl = feed.iconUrl;
  return {
    kind: 'rss',
    format: feed.format,
    inputUrl,
    feedUrl,
    siteUrl,
    name: feed.title,
    description: feed.description,
    iconUrl,
    items: previewItems(feed),
    selectors: null,
    warning: feed.items.length === 0 ? 'This feed parsed correctly but currently contains no items.' : null,
  };
}

export function feedCandidatesFromHtml(html: string, pageUrl: string): string[] {
  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const out: string[] = [];
  $('link[rel~="alternate"], link[rel="feed"], a[type*="rss"], a[type*="atom"]').each((_, el) => {
    const type = ($(el).attr('type') ?? '').toLowerCase();
    const title = ($(el).attr('title') ?? '').toLowerCase();
    const href = $(el).attr('href');
    if (!href) return;
    const isFeed = /(rss|atom|feed\+json|json)/.test(type) || /(rss|atom|feed)/.test(title);
    if (!isFeed) return;
    const url = resolveUrl(pageUrl, href);
    if (url && !seen.has(url)) {
      seen.add(url);
      out.push(url);
    }
  });
  return out.slice(0, 6);
}

async function probeFeeds(candidates: string[], pageUrl: string): Promise<DiscoverResult | null> {
  for (let i = 0; i < candidates.length; i += 3) {
    const batch = candidates.slice(i, i + 3);
    const results = await Promise.all(
      batch.map(async (candidate) => {
        try {
          const res = await safeFetch(candidate, { timeoutMs: 7000, maxBytes: 2 * 1024 * 1024 });
          if (res.status < 200 || res.status >= 300) return null;
          const feed = tryParseFeed(res.body, res.finalUrl);
          return feed ? { feed, feedUrl: res.finalUrl } : null;
        } catch {
          return null;
        }
      }),
    );
    const hit = results.find(Boolean);
    if (hit) return toFeedResult(hit.feed, pageUrl, hit.feedUrl, pageUrl);
  }
  return null;
}

function hostTitle(pageUrl: string): string {
  return new URL(pageUrl).hostname.replace(/^www\./, '');
}

/**
 * Find an RSS/Atom/JSON feed for a site, or fall back to scraping its article listing.
 * `mode: 'web'` skips feed detection and returns a web-source preview.
 */
export async function discover(
  rawUrl: string,
  options: { mode?: 'auto' | 'web'; selectors?: SelectorConfig | null } = {},
): Promise<DiscoverResult> {
  const inputUrl = normalizeUrl(rawUrl);
  if (options.mode === 'web') return previewWeb(inputUrl, options.selectors ?? null);

  let first;
  try {
    first = await safeFetch(inputUrl, { timeoutMs: 12000, maxBytes: 5 * 1024 * 1024 });
  } catch (error) {
    if (error instanceof FetchError) throw error;
    throw new FetchError((error as Error).message);
  }
  if (first.status < 200 || first.status >= 300) {
    throw new FetchError(`The site responded with HTTP ${first.status}. Check the address and try again.`);
  }

  const direct = tryParseFeed(first.body, first.finalUrl);
  if (direct) return toFeedResult(direct, inputUrl, first.finalUrl);

  const pageUrl = first.finalUrl;
  const htmlCandidates = feedCandidatesFromHtml(first.body, pageUrl);
  let candidates = [...new Set(htmlCandidates)];
  const origin = new URL(pageUrl).origin;
  for (const path of FEED_PATHS) {
    const candidate = resolveUrl(origin, path);
    if (candidate && !candidates.includes(candidate)) candidates.push(candidate);
  }
  candidates = candidates.slice(0, 9);
  const probed = await probeFeeds(candidates, pageUrl);
  if (probed) return probed;

  return previewFromHtml(first.body, inputUrl, pageUrl, null);
}

function previewWeb(inputUrl: string, selectors: SelectorConfig | null): Promise<DiscoverResult> {
  return safeFetch(inputUrl, { timeoutMs: 12000, maxBytes: 5 * 1024 * 1024 }).then((res) => {
    if (res.status < 200 || res.status >= 300) {
      throw new FetchError(`The site responded with HTTP ${res.status}. Check the address and try again.`);
    }
    return previewFromHtml(res.body, inputUrl, res.finalUrl, selectors);
  });
}

function previewFromHtml(
  html: string,
  inputUrl: string,
  pageUrl: string,
  selectors: SelectorConfig | null,
): DiscoverResult {
  const scraped = scrapeListing(html, pageUrl, selectors);
  const items = scraped.items.slice(0, 8);
  const fallbackName = hostTitle(pageUrl);
  let warning: string | null = null;
  if (items.length === 0) {
    warning = selectors
      ? 'Those selectors did not find any articles. Check the CSS selectors and try again.'
      : 'No feed was found and no article links could be detected automatically. Add CSS selectors below to teach Malli where the articles are.';
  } else if (!selectors) {
    warning = `No RSS feed was found. Malli can watch this page as a web source — ${items.length === 8 ? 'at least 8' : items.length} article${items.length === 1 ? '' : 's'} detected.`;
  }
  return {
    kind: 'web',
    format: null,
    inputUrl,
    feedUrl: pageUrl,
    siteUrl: pageUrl,
    name: scraped.title || fallbackName,
    description: scraped.description,
    iconUrl: scraped.iconUrl,
    items,
    selectors: selectors ?? null,
    warning,
  };
}
