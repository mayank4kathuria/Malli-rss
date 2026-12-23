import * as cheerio from 'cheerio';
import sanitizeHtml from 'sanitize-html';
import { resolveUrl } from './http';

const ALLOWED_TAGS = [
  'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'cite', 'code', 'col', 'colgroup', 'dd', 'del', 'div',
  'dl', 'dt', 'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins',
  'kbd', 'li', 'mark', 'ol', 'p', 'picture', 'pre', 'q', 's', 'small', 'source', 'span', 'strong', 'sub',
  'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul',
];

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height', 'loading', 'decoding', 'referrerpolicy'],
    source: ['src', 'srcset', 'type', 'media'],
    th: ['colspan', 'rowspan', 'scope'],
    td: ['colspan', 'rowspan'],
    code: ['class'],
    pre: ['class'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['http', 'https'], source: ['http', 'https'] },
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  transformTags: {
    a: (tagName, attribs) => {
      if (!attribs.href) return { tagName, attribs };
      return {
        tagName: 'a',
        attribs: { ...attribs, target: '_blank', rel: 'noopener noreferrer nofollow' },
      };
    },
    img: (tagName, attribs) => ({
      tagName: 'img',
      attribs: { ...attribs, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' },
    }),
  },
  exclusiveFilter: (frame) => {
    if (frame.tag === 'img') {
      const w = Number(frame.attribs.width ?? 0);
      const h = Number(frame.attribs.height ?? 0);
      if ((w > 0 && w <= 2) || (h > 0 && h <= 2)) return true;
      return !frame.attribs.src;
    }
    return false;
  },
};

export function stripHtml(html: string | null | undefined): string {
  if (!html) return '';
  return sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} })
    .replace(/\s+/g, ' ')
    .trim();
}

export function truncateText(text: string, max = 240): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > max * 0.6 ? lastSpace : max).trimEnd()}…`;
}

export function plainExcerpt(html: string | null | undefined, max = 240): string {
  return truncateText(stripHtml(html), max);
}

export function sanitizeArticleHtml(html: string, baseUrl: string): string {
  const $ = cheerio.load(`<div id="__malli_root">${html}</div>`);
  const root = $('#__malli_root');

  root.find('script, style, noscript, template, iframe, form, button, input, select, textarea, svg, canvas').remove();
  root.find('*').each((_, el) => {
    const $el = $(el);
    for (const attr of Object.keys(el.attribs ?? {})) {
      if (/^on/i.test(attr)) $el.removeAttr(attr);
    }
    const tag = (el as unknown as { tagName?: string }).tagName?.toLowerCase();
    if (tag === 'img') {
      const lazy = $el.attr('data-src') || $el.attr('data-lazy-src') || $el.attr('data-original') || $el.attr('data-url');
      const src = $el.attr('src');
      if (lazy && (!src || src.startsWith('data:') || src === 'about:blank')) $el.attr('src', lazy);
      else if (src && (src.startsWith('data:') || src === 'about:blank')) $el.removeAttr('src');
      const lazySrcset = $el.attr('data-srcset') || $el.attr('data-lazy-srcset');
      if (lazySrcset && !$el.attr('srcset')) $el.attr('srcset', lazySrcset);
    }
  });

  root.find('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href) return;
    if (href.startsWith('#')) {
      $(el).removeAttr('href');
      return;
    }
    const resolved = resolveUrl(baseUrl, href);
    if (resolved) $(el).attr('href', resolved);
    else $(el).removeAttr('href');
  });

  root.find('img[src]').each((_, el) => {
    const src = $(el).attr('src');
    if (!src) return;
    const resolved = resolveUrl(baseUrl, src);
    if (resolved) $(el).attr('src', resolved);
    else $(el).removeAttr('src');
  });

  root.find('img[srcset], source[srcset]').each((_, el) => {
    const raw = $(el).attr('srcset');
    if (!raw) return;
    const resolved = raw
      .split(',')
      .map((part) => {
        const [url, ...descriptor] = part.trim().split(/\s+/);
        const abs = resolveUrl(baseUrl, url);
        return abs ? [abs, ...descriptor].join(' ') : null;
      })
      .filter(Boolean)
      .join(', ');
    if (resolved) $(el).attr('srcset', resolved);
    else $(el).removeAttr('srcset');
  });

  root.find('source[src]').each((_, el) => {
    const src = $(el).attr('src');
    const resolved = src ? resolveUrl(baseUrl, src) : null;
    if (resolved) $(el).attr('src', resolved);
    else $(el).removeAttr('src');
  });

  return sanitizeHtml(root.html() ?? '', SANITIZE_OPTIONS);
}

/** Plain text with paragraph breaks, used for reading time and fallback summaries. */
export function htmlToPlainText(html: string): string {
  const withBreaks = html
    .replace(/<\/(p|div|h[1-6]|li|blockquote|tr)>/gi, '$& ')
    .replace(/<br\s*\/?>/gi, ' ');
  return stripHtml(withBreaks);
}
