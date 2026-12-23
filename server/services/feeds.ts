import { createHash } from 'node:crypto';
import * as cheerio from 'cheerio';
import { parseFeed } from 'feedsmith';
import { resolveUrl } from '../http';
import { plainExcerpt, sanitizeArticleHtml, stripHtml } from '../sanitize';

export interface NormalizedItem {
  guid: string;
  url: string | null;
  title: string;
  author: string | null;
  excerpt: string | null;
  feedContent: string | null;
  imageUrl: string | null;
  publishedAt: string | null;
}

export interface NormalizedFeed {
  format: string;
  title: string;
  description: string | null;
  siteUrl: string | null;
  iconUrl: string | null;
  items: NormalizedItem[];
}

type Loose = Record<string, any>;

function textOf(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return textOf(value[0]);
  if (typeof value === 'object') {
    const obj = value as Loose;
    if (typeof obj.value === 'string') return obj.value.trim();
    if (typeof obj.text === 'string') return obj.text.trim();
  }
  return '';
}

function toIsoDate(value: unknown): string | null {
  if (value == null) return null;
  let date: Date;
  if (value instanceof Date) date = value;
  else if (typeof value === 'number') date = new Date(value < 1e12 ? value * 1000 : value);
  else {
    const text = textOf(value) || String(value);
    if (!text) return null;
    date = new Date(text);
  }
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function pickUrl(candidates: unknown[], baseUrl: string): string | null {
  for (const candidate of candidates) {
    const raw =
      typeof candidate === 'string'
        ? candidate
        : candidate && typeof candidate === 'object'
          ? textOf((candidate as Loose).url) || textOf((candidate as Loose).href) || textOf((candidate as Loose).src)
          : '';
    if (!raw) continue;
    const resolved = resolveUrl(baseUrl, raw);
    if (resolved) return resolved;
  }
  return null;
}

function urlFromList(value: unknown): string[] {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [value];
  return list.flatMap((entry) => {
    if (!entry) return [];
    if (Array.isArray(entry)) return urlFromList(entry);
    if (typeof entry === 'object') {
      const obj = entry as Loose;
      return [textOf(obj.url), textOf(obj.href), textOf(obj.src)].filter(Boolean);
    }
    return [];
  });
}

function firstImageInHtml(html: string): string | null {
  if (!html) return null;
  const $ = cheerio.load(html);
  const src = $('img').first().attr('src');
  return src ? src.trim() : null;
}

function imageFromHtml(html: string | null, baseUrl: string): string | null {
  if (!html) return null;
  const src = firstImageInHtml(html);
  return src ? resolveUrl(baseUrl, src) : null;
}

function feedDate(value: unknown): string | null {
  return toIsoDate(value);
}

function hashGuid(...parts: Array<string | null | undefined>): string {
  return createHash('sha1').update(parts.map((p) => p ?? '').join('|')).digest('hex');
}

function finishItem(
  input: {
    guid?: unknown;
    url?: unknown;
    title?: unknown;
    author?: string | null;
    summaryHtml?: string | null;
    contentHtml?: string | null;
    date?: unknown;
    images?: unknown[];
  },
  baseUrl: string,
): NormalizedItem | null {
  const url = pickUrl([input.url], baseUrl);
  const title = stripHtml(textOf(input.title)) || 'Untitled';
  const rawContent = textOf(input.contentHtml) || null;
  const rawSummary = textOf(input.summaryHtml) || null;
  const contentForImages = rawContent || rawSummary;
  const imageUrl =
    pickUrl(input.images ?? [], baseUrl) ||
    imageFromHtml(contentForImages, baseUrl) ||
    imageFromHtml(rawSummary, baseUrl);
  const articleBase = url ?? baseUrl;
  const feedContentRaw = rawContent || rawSummary;
  const feedContent = feedContentRaw ? sanitizeArticleHtml(feedContentRaw, articleBase) : null;
  const excerpt = plainExcerpt(rawSummary || rawContent || title, 240) || null;
  const guidRaw = textOf(input.guid).trim();
  const guid = guidRaw || url || hashGuid(title, toIsoDate(input.date));
  return {
    guid,
    url,
    title,
    author: input.author || null,
    excerpt,
    feedContent,
    imageUrl,
    publishedAt: feedDate(input.date),
  };
}

function personName(authors: unknown): string | null {
  if (!Array.isArray(authors)) return null;
  for (const author of authors) {
    const name = textOf((author as Loose)?.name);
    if (name) return name;
    const email = textOf((author as Loose)?.email);
    if (email) return email.split('@')[0];
  }
  return null;
}

/** Parse an RSS, Atom, RDF or JSON Feed document into a single normalized shape. */
export function parseFeedContent(content: string, feedUrl: string): NormalizedFeed {
  let parsed: { format: string; feed: Loose };
  try {
    parsed = parseFeed(content) as unknown as { format: string; feed: Loose };
  } catch (error) {
    throw new Error(`Not a valid RSS, Atom, RDF or JSON feed (${(error as Error).message.split('\n')[0]}).`);
  }
  const { format, feed } = parsed;
  if (!feed || typeof feed !== 'object') throw new Error('The feed could not be read.');

  let siteUrl: string | null = null;
  let iconUrl: string | null = null;
  let title = '';
  let description: string | null = null;
  const items: NormalizedItem[] = [];

  if (format === 'rss' || format === 'rdf') {
    title = stripHtml(textOf(feed.title));
    siteUrl = pickUrl([feed.link], feedUrl);
    const rawDescription = textOf(feed.description);
    description = rawDescription ? plainExcerpt(rawDescription, 280) || null : null;
    iconUrl = pickUrl([feed.image?.url, feed.icon, feed.logo], feedUrl);
    for (const raw of (feed.items ?? []) as Loose[]) {
      const atomEntry = raw.atom as Loose | undefined;
      const contentHtml =
        textOf(raw.content?.encoded) || textOf(atomEntry?.content?.value) || textOf(atomEntry?.content);
      const summaryHtml = textOf(raw.description) || textOf(atomEntry?.summary) || textOf(raw.summary);
      const date =
        raw.pubDate ??
        raw.atom?.published ??
        raw.atom?.updated ??
        raw.dc?.dates?.[0] ??
        raw.dcterms?.issued?.[0] ??
        raw.dcterms?.modified?.[0] ??
        raw.dcterms?.created?.[0];
      const link =
        textOf(raw.link) ||
        pickUrl(atomEntry?.links?.map((l: Loose) => ({ href: l.href, rel: l.rel })), feedUrl) ||
        textOf(raw.guid?.value);
      const images = [
        ...urlFromList(raw.media?.contents),
        ...urlFromList(raw.media?.content),
        ...urlFromList(raw.media?.thumbnail),
        ...urlFromList(raw.media?.thumbnails),
        ...urlFromList(raw.enclosures?.filter((e: Loose) => /^image\//i.test(textOf(e?.type)) || /\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(textOf(e?.url)))),
        textOf(raw.itunes?.image?.href) || textOf(raw.itunes?.image?.url),
      ];
      const item = finishItem(
        {
          guid: raw.guid?.value ?? raw.rdf?.about ?? raw.atom?.id,
          url: link,
          title: raw.title ?? atomEntry?.title,
          author: personName(raw.authors) ?? personName(raw.dc?.creators) ?? personName(atomEntry?.authors),
          summaryHtml,
          contentHtml,
          date,
          images,
        },
        siteUrl ?? feedUrl,
      );
      if (item) items.push(item);
    }
  } else if (format === 'atom') {
    title = stripHtml(textOf(feed.title));
    const links = (feed.links ?? []) as Loose[];
    siteUrl = pickUrl(links.filter((l) => !l.rel || l.rel === 'alternate'), feedUrl) ?? pickUrl(feed.id, feedUrl);
    description = plainExcerpt(textOf(feed.subtitle), 280) || null;
    iconUrl = pickUrl([feed.icon, feed.logo], feedUrl);
    for (const raw of (feed.entries ?? []) as Loose[]) {
      const links = (raw.links ?? []) as Loose[];
      const alternate =
        links.find((l) => (!l.rel || l.rel === 'alternate') && l.href) ??
        links.find((l) => l.rel === 'self') ??
        links[0];
      const imageLinks = links.filter((l) => l.rel === 'enclosure' && /^image\//i.test(textOf(l.type)));
      const summaryHtml = textOf(raw.summary);
      const contentHtml = textOf(raw.content);
      const contentIsImage = raw.content?.src && /^image\//i.test(textOf(raw.content?.type));
      const item = finishItem(
        {
          guid: raw.id,
          url: alternate?.href,
          title: raw.title,
          author: personName(raw.authors),
          summaryHtml,
          contentHtml: contentIsImage ? summaryHtml : contentHtml || summaryHtml,
          date: raw.published ?? raw.updated,
          images: [...imageLinks.map((l) => l.href), textOf(raw.content?.src)],
        },
        siteUrl ?? feedUrl,
      );
      if (item) items.push(item);
    }
  } else if (format === 'json') {
    title = stripHtml(textOf(feed.title));
    siteUrl = pickUrl([feed.home_page_url], feedUrl);
    description = rawToExcerpt(feed.description);
    iconUrl = pickUrl([feed.icon, feed.favicon], feedUrl);
    for (const raw of (feed.items ?? []) as Loose[]) {
      const summaryHtml = textOf(raw.summary);
      const contentHtml = textOf(raw.content_html) || (textOf(raw.content_text) ? `<p>${escapeHtml(textOf(raw.content_text))}</p>` : '');
      const item = finishItem(
        {
          guid: raw.id,
          url: raw.url || raw.external_url,
          title: raw.title,
          author: personName(raw.authors) ?? textOf(raw.author?.name) ?? null,
          summaryHtml,
          contentHtml,
          date: raw.date_published ?? raw.date_modified,
          images: [raw.image, raw.banner_image, ...urlFromList(raw.attachments?.map((a: Loose) => a.url))],
        },
        siteUrl ?? feedUrl,
      );
      if (item) items.push(item);
    }
  }

  return {
    format,
    title: title || new URL(feedUrl).hostname.replace(/^www\./, ''),
    description,
    siteUrl,
    iconUrl,
    items,
  };
}

function rawToExcerpt(value: unknown): string | null {
  const text = stripHtml(textOf(value));
  return text ? plainExcerpt(text, 280) || null : null;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
