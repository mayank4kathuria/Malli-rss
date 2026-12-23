import { Readability } from '@mozilla/readability';
import * as cheerio from 'cheerio';
import { JSDOM } from 'jsdom';
import { resolveUrl } from '../http';
import { sanitizeArticleHtml, stripHtml } from '../sanitize';

export interface ExtractedArticle {
  title: string | null;
  byline: string | null;
  excerpt: string | null;
  contentHtml: string;
  textLength: number;
  imageUrl: string | null;
}

function meta($: cheerio.CheerioAPI, ...selectors: string[]): string {
  for (const selector of selectors) {
    const value = $(selector).first().attr('content')?.trim();
    if (value) return value;
  }
  return '';
}

function fallbackExtract(html: string, url: string): ExtractedArticle | null {
  const $ = cheerio.load(html);
  const title = meta($, 'meta[property="og:title"]', 'meta[name="twitter:title"]') || $('title').first().text().trim() || null;
  const byline = meta($, 'meta[name="author"]', 'meta[property="article:author"]') || null;
  const description = meta($, 'meta[property="og:description"]', 'meta[name="description"]') || null;
  const image = meta($, 'meta[property="og:image"]', 'meta[name="twitter:image"]');
  const candidates = [$('article').first(), $('main').first(), $('[itemprop="articleBody"]').first()];
  for (const candidate of candidates) {
    if (!candidate.length) continue;
    const clone = candidate.clone();
    clone.find('script, style, nav, header, footer, aside, form, iframe, button, svg').remove();
    const inner = clone.html() ?? '';
    const clean = sanitizeArticleHtml(inner, url);
    const textLength = stripHtml(clean).length;
    if (textLength >= 300) {
      return {
        title: title ? stripHtml(title) : null,
        byline,
        excerpt: description || null,
        contentHtml: clean,
        textLength,
        imageUrl: image ? resolveUrl(url, image) : null,
      };
    }
  }
  return null;
}

/** Extract the main readable article from a page. Returns sanitized HTML with absolute URLs. */
export function extractArticle(html: string, url: string): ExtractedArticle {
  let readability: ExtractedArticle | null = null;
  try {
    const dom = new JSDOM(html, { url });
    const $ = cheerio.load(html);
    const image = meta($, 'meta[property="og:image"]', 'meta[name="twitter:image"]');
    const reader = new Readability(dom.window.document);
    const parsed = reader.parse();
    if (parsed?.content) {
      const clean = sanitizeArticleHtml(parsed.content, url);
      const textLength = stripHtml(clean).length;
      if (textLength >= 180) {
        readability = {
          title: parsed.title ? stripHtml(parsed.title) : null,
          byline: parsed.byline ? stripHtml(parsed.byline) : null,
          excerpt: parsed.excerpt || null,
          contentHtml: clean,
          textLength,
          imageUrl: image ? resolveUrl(url, image) : null,
        };
      }
    }
  } catch {
    readability = null;
  }

  const article = readability ?? fallbackExtract(html, url);
  if (!article) throw new Error('No readable article content could be extracted from this page.');
  return article;
}
