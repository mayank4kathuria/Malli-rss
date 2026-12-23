import * as cheerio from 'cheerio';
import type { PreviewItem, SelectorConfig } from '../../shared/types';
import { resolveUrl } from '../http';
import { truncateText } from '../sanitize';

export interface ScrapedListing {
  title: string;
  description: string | null;
  iconUrl: string | null;
  items: PreviewItem[];
  usedAuto: boolean;
}

function metaContent($: cheerio.CheerioAPI, selector: string): string {
  return $(selector).first().attr('content')?.trim() ?? '';
}

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function parseDateValue(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const date = new Date(raw.trim());
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function pageMeta($: cheerio.CheerioAPI, pageUrl: string): Pick<ScrapedListing, 'title' | 'description' | 'iconUrl'> {
  const title = metaContent($, 'meta[property="og:site_name"]') || clean($('title').first().text()) || new URL(pageUrl).hostname;
  const description = metaContent($, 'meta[property="og:description"]') || metaContent($, 'meta[name="description"]') || null;
  const iconHref = $('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]').first().attr('href');
  const iconUrl = iconHref ? resolveUrl(pageUrl, iconHref) : null;
  return { title: clean(title), description: description ? truncateText(description, 280) : null, iconUrl };
}

function firstImageIn(root: cheerio.Cheerio<any>, baseUrl: string): string | null {
  const img = root.find('img').first();
  const src = img.attr('src') || img.attr('data-src') || img.attr('data-lazy-src') || img.attr('data-original');
  if (!src || src.startsWith('data:')) return null;
  return resolveUrl(baseUrl, src);
}

function extractWithSelectors($: cheerio.CheerioAPI, pageUrl: string, selectors: SelectorConfig): PreviewItem[] {
  const containers = $(selectors.item || 'article');
  const out: PreviewItem[] = [];
  const seen = new Set<string>();
  containers.each((_, el) => {
    const container = $(el);
    const linkEl = selectors.link ? container.find(selectors.link).first() : container.find('a[href]').first();
    const href = linkEl.attr('href');
    const url = href ? resolveUrl(pageUrl, href) : null;
    if (!url || seen.has(url)) return;
    const titleEl = selectors.title ? container.find(selectors.title).first() : container.find('h1, h2, h3, h4, [class*="title"]').first();
    const title = clean((titleEl.length ? titleEl : linkEl).text()) || clean(linkEl.text());
    if (!title || title.length < 3) return;
    const summaryEl = selectors.summary ? container.find(selectors.summary).first() : null;
    const dateEl = selectors.date ? container.find(selectors.date).first() : container.find('time').first();
    const dateRaw = dateEl.attr('datetime') || dateEl.text();
    let imageUrl: string | null = null;
    if (selectors.image) {
      const img = container.find(selectors.image).first();
      const src = img.attr('src') || img.attr('data-src') || img.attr('data-lazy-src') || img.attr('data-original');
      imageUrl = src ? resolveUrl(pageUrl, src) : null;
    } else {
      imageUrl = firstImageIn(container, pageUrl);
    }
    seen.add(url);
    out.push({
      title: title.slice(0, 300),
      url,
      publishedAt: parseDateValue(dateRaw),
      excerpt: summaryEl && summaryEl.length ? truncateText(clean(summaryEl.text()), 240) || null : null,
      imageUrl,
    });
  });
  return out.slice(0, 50);
}

type JsonLdNode = Record<string, any>;

function walkJsonLd(value: unknown, visit: (node: JsonLdNode) => void): void {
  if (!value) return;
  if (Array.isArray(value)) {
    for (const entry of value) walkJsonLd(entry, visit);
    return;
  }
  if (typeof value !== 'object') return;
  const node = value as JsonLdNode;
  visit(node);
  if (node['@graph']) walkJsonLd(node['@graph'], visit);
  for (const key of ['itemListElement', 'item', 'mainEntity', 'hasPart', 'blogPost']) {
    if (node[key]) walkJsonLd(node[key], visit);
  }
}

function typesOf(node: JsonLdNode): string[] {
  const type = node['@type'];
  return (Array.isArray(type) ? type : [type]).filter((t): t is string => typeof t === 'string').map((t) => t.toLowerCase());
}

function imageFromJsonLd(value: unknown, baseUrl: string): string | null {
  if (!value) return null;
  if (typeof value === 'string') return resolveUrl(baseUrl, value);
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = imageFromJsonLd(entry, baseUrl);
      if (found) return found;
    }
    return null;
  }
  if (typeof value === 'object') {
    const obj = value as JsonLdNode;
    return resolveUrl(baseUrl, String(obj.url ?? obj.contentUrl ?? obj['@id'] ?? '')) ?? null;
  }
  return null;
}

function scrapeJsonLd($: cheerio.CheerioAPI, pageUrl: string): PreviewItem[] {
  const out: PreviewItem[] = [];
  const seen = new Set<string>();
  $('script[type="application/ld+json"]').each((_, script) => {
    let data: unknown;
    try {
      data = JSON.parse($(script).text());
    } catch {
      return;
    }
    walkJsonLd(data, (node) => {
      const types = typesOf(node);
      const isArticle = types.some((t) => ['article', 'newsarticle', 'blogposting', 'reportagenewsarticle', 'techarticle'].includes(t));
      const isListItem = types.includes('listitem');
      if (!isArticle && !(isListItem && node.item)) return;
      const source = isListItem ? (typeof node.item === 'object' ? (node.item as JsonLdNode) : {}) : node;
      const rawUrl = String(source.url ?? source.mainEntityOfPage?.['@id'] ?? source.mainEntityOfPage ?? node.url ?? node.item ?? '');
      const url = resolveUrl(pageUrl, rawUrl);
      if (!url || seen.has(url)) return;
      const title = clean(String(source.headline ?? source.name ?? ''));
      if (!title) return;
      seen.add(url);
      out.push({
        title: title.slice(0, 300),
        url,
        publishedAt: parseDateValue(String(source.datePublished ?? source.dateCreated ?? source.dateModified ?? '')),
        excerpt: source.description ? truncateText(clean(String(source.description)), 240) : null,
        imageUrl: imageFromJsonLd(source.image ?? source.thumbnailUrl, pageUrl),
      });
    });
  });
  return out.slice(0, 40);
}

function scrapeArticles($: cheerio.CheerioAPI, pageUrl: string): PreviewItem[] {
  const out: PreviewItem[] = [];
  $('article').each((_, el) => {
    const root = $(el);
    let anchor = root.find('h1 a[href], h2 a[href], h3 a[href], h4 a[href]').first();
    if (!anchor.length) {
      const heading = root.find('h1, h2, h3, h4').first();
      anchor = heading.find('a[href]').first();
      if (!anchor.length) anchor = root.find('a[href]').first();
    }
    const url = resolveUrl(pageUrl, anchor.attr('href') ?? '');
    if (!url) return;
    const heading = root.find('h1, h2, h3, h4').first();
    const title = clean((heading.length ? heading.text() : '') || anchor.attr('title') || anchor.text());
    if (!title || title.length < 3) return;
    const time = root.find('time').first();
    out.push({
      title: title.slice(0, 300),
      url,
      publishedAt: parseDateValue(time.attr('datetime') || time.text()),
      excerpt: truncateText(clean(root.find('p').first().text()), 240) || null,
      imageUrl: firstImageIn(root, pageUrl),
    });
  });
  return out;
}

function signature(el: any): string {
  const anyEl = el as unknown as { tagName?: string; attribs?: Record<string, string> };
  const classes = (anyEl.attribs?.class ?? '').split(/\s+/).filter(Boolean).sort().slice(0, 2).join('.');
  return `${anyEl.tagName ?? 'node'}.${classes}`;
}

function scrapeHeuristic($: cheerio.CheerioAPI, pageUrl: string): PreviewItem[] {
  const groups = new Map<string, Array<{ anchor: cheerio.Cheerio<any>; url: string; title: string }>>();
  const pageHost = new URL(pageUrl).hostname;
  $('a[href]').each((_, el) => {
    const anchor = $(el);
    if (anchor.closest('nav, header, footer, aside, [role="navigation"], [role="banner"], [role="contentinfo"]').length) return;
    const title = clean(anchor.text());
    if (title.length < 24 || title.length > 220) return;
    const href = anchor.attr('href');
    if (!href || href.startsWith('#') || /^(javascript|mailto|tel):/i.test(href)) return;
    const url = resolveUrl(pageUrl, href);
    if (!url || url === pageUrl) return;
    const parsed = new URL(url);
    if (parsed.hostname !== pageHost) return;
    if (/\/(tag|tags|category|categories|author|authors|page|search|login|signup|register|about|contact|privacy|terms)(\/|$)/i.test(parsed.pathname)) return;
    if (anchor.find('img').length && title.length < 24) return;
    const parent = anchor.parent().get(0);
    if (!parent) return;
    const key = signature(parent);
    const group = groups.get(key) ?? [];
    if (!group.some((entry) => entry.url === url)) group.push({ anchor, url, title });
    groups.set(key, group);
  });

  let best: Array<{ anchor: cheerio.Cheerio<any>; url: string; title: string }> = [];
  let bestScore = 0;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const score = group.reduce((sum, entry) => sum + Math.min(entry.title.length, 90), 0);
    if (score > bestScore) {
      best = group;
      bestScore = score;
    }
  }

  return best.slice(0, 35).map(({ anchor, url, title }) => {
    const container = anchor.parent();
    const time = container.find('time').first().length ? container.find('time').first() : container.parent().find('time').first();
    const paragraph = container.find('p').first().length ? container.find('p').first() : container.parent().find('p').first();
    return {
      title: title.slice(0, 300),
      url,
      publishedAt: parseDateValue(time.attr('datetime') || time.text()),
      excerpt: truncateText(clean(paragraph.text()), 240) || null,
      imageUrl: firstImageIn(anchor, pageUrl) ?? firstImageIn(container, pageUrl),
    };
  });
}

/** Scrape an article listing from already-fetched HTML. Uses user selectors when given, otherwise auto-detects. */
export function scrapeListing(html: string, pageUrl: string, selectors?: SelectorConfig | null): ScrapedListing {
  const $ = cheerio.load(html);
  const meta = pageMeta($, pageUrl);
  if (selectors && (selectors.item || selectors.title || selectors.link)) {
    return { ...meta, items: extractWithSelectors($, pageUrl, selectors), usedAuto: false };
  }

  const seen = new Set<string>();
  const merged: PreviewItem[] = [];
  const add = (items: PreviewItem[]) => {
    for (const item of items) {
      if (!item.url || seen.has(item.url) || seen.size >= 35) continue;
      seen.add(item.url);
      merged.push(item);
    }
  };
  add(scrapeJsonLd($, pageUrl));
  add(scrapeArticles($, pageUrl));
  if (merged.length < 8) add(scrapeHeuristic($, pageUrl));

  return { ...meta, items: merged.slice(0, 35), usedAuto: true };
}
