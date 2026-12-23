// Local fixture websites for screenshots and end-to-end checks. Run with: npx tsx tests/demo-fixture.ts
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

const svg = (label: string, from: string, to: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs><linearGradient id="g" x1="0" y1="0" x2="1200" y2="630" gradientUnits="userSpaceOnUse"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
<rect width="1200" height="630" fill="url(#g)"/><circle cx="1020" cy="110" r="220" fill="rgba(255,255,255,.09)"/><circle cx="130" cy="580" r="190" fill="rgba(0,0,0,.2)"/>
<path d="M0 470 C300 380 500 560 780 450 C980 370 1090 420 1200 380 L1200 630 L0 630Z" fill="rgba(0,0,0,.22)"/>
<text x="80" y="105" font-family="system-ui,sans-serif" font-weight="700" font-size="24" letter-spacing="4" fill="rgba(255,255,255,.72)">${label.toUpperCase()}</text>
<text x="80" y="350" font-family="ui-serif,Georgia,serif" font-weight="700" font-size="64" fill="#fff">${label}</text></svg>`;

const images: Record<string, { label: string; from: string; to: string }> = {
  'personal-web': { label: 'Personal web', from: '#3b4dd8', to: '#8b5cf6' },
  'local-first': { label: 'Local-first', from: '#0f766e', to: '#22c55e' },
  'field-guide': { label: 'Field guide', from: '#9a3412', to: '#f59e0b' },
  'slow-web': { label: 'Slow web', from: '#1e3a8a', to: '#0ea5e9' },
  'odd-one': { label: 'Odd markup', from: '#831843', to: '#fb7185' },
  'odd-two': { label: 'Strange classes', from: '#3f3f46', to: '#a1a1aa' },
  'plain-one': { label: 'Calm tools', from: '#4c1d95', to: '#ec4899' },
  'plain-two': { label: 'Quiet feeds', from: '#134e4a', to: '#14b8a6' },
};

function image(labelKey: string): string {
  const spec = images[labelKey] ?? { label: 'Malli', from: '#4f46e5', to: '#06b6d4' };
  return svg(spec.label, spec.from, spec.to);
}

const articleBody = (title: string, heroKey: string) => `
<p class="lede">There is a particular kind of calm that arrives when your reading list stops trying to sell you something. No infinite recommendations, no outrage-ranked river — just the handful of writers you chose, arriving in the order they pressed publish.</p>
<p>${title} is a story about that feeling, and about the small technical choices that make it possible. Feeds are unglamorous. They do not need a tracking pixel or a login wall. They are, at heart, a list of entries with a title, a link, a date and some words.</p>
<figure><img src="/img/${heroKey}" alt="Article illustration"><figcaption>Your reading room can live on hardware you actually own.</figcaption></figure>
<h2>The channel model</h2>
<p>When feeds are arranged like channels, the question changes from “what should I read next?” to “who do I want to hear from?” That is a healthier question. You can drop into a channel, catch up on what you missed, and leave without being pulled into a feed of someone else’s choosing.</p>
<blockquote>Attention is not a resource to be harvested. It is a place to live.</blockquote>
<p>Full-text previews matter too. Opening a story should not feel like leaving the room. With the readable text extracted and stored locally, a slow or vanished website no longer takes the article with it.</p>
<h2>What stays on your machine</h2>
<p>Everything you see here lives in a SQLite file on the machine running Malli. Read states, bookmarks and reading queues are rows in a table. Backups are a file copy. There is no subscription tier waiting in the wings, and no “export your data” button hidden behind three menus.</p>
<ul><li>Items are deduplicated by feed ID or canonical URL.</li><li>Full articles are extracted once and cached.</li><li>Feeds without an RSS endpoint can still be watched as web pages.</li></ul>
<p>None of this is nostalgic. It is simply a preference for tools that get quieter the longer you use them.</p>
<p>The web is large, messy and alive. A reading room should make it feel a little more like a library and a little less like an airport terminal.</p>`;

function article(title: string, key: string): string {
  const heroKey = key;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title} — Fieldnotes</title>
<meta property="og:title" content="${title}"><meta property="og:description" content="An unhurried essay about the open web, calm tools and reading on your own terms.">
<meta property="og:image" content="/img/${key}"><link rel="icon" href="/img/local-first"></head><body>
<header><nav><a href="/">Fieldnotes</a></nav></header><main><article><h1>${title}</h1><p>By Ananya Mehrotra · 8 min read</p>${articleBody(title, heroKey)}</article></main></body></html>`;
}

const rssTitles = [
  ['The quiet return of the personal website', 'personal-web', 'Design', 3],
  ['Why local-first software feels different', 'local-first', 'Tools', 9],
  ['A field guide to reading without an algorithm', 'field-guide', 'Reading', 26],
  ['Small tools, long memories', null, 'Notes', 31],
  ['Links for a slow Sunday', null, 'Links', 52],
];

const baseUrl = (req: IncomingMessage) => `http://${req.headers.host}`;

function rss(base: string): string {
  const now = Date.now();
  const items = rssTitles.map(([title, key, category, hours], index) => {
    const date = new Date(now - Number(hours) * 3_600_000).toUTCString();
    const slug = String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const imageHtml = key ? `<p><img src="${base}/img/${key}" alt=""></p>` : '';
    return `<item><title>${title}</title><link>${base}/articles/${slug}</link><guid>fieldnotes-${index + 1}</guid><category>${category}</category><pubDate>${date}</pubDate>
<description><![CDATA[${imageHtml}<p>${index === 0 ? 'Personal sites are blooming again — small, opinionated corners of the web that feel made by a person, not a growth team.' : index === 1 ? 'When your tools keep their data on your machine, the relationship changes: they become yours to keep, inspect and pass on.' : index === 2 ? 'Three simple states — unread, saved, later — are enough to turn a firehose of updates into a reading practice.' : index === 3 ? 'A short note on why the most durable software tends to be the least dramatic.' : 'Five good reads about the open web for an unhurried afternoon.'}</p>]]></description>
${index < 3 ? `<content:encoded><![CDATA[${articleBody(String(title), String(key ?? 'local-first'))}]]></content:encoded>` : ''}</item>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Fieldnotes</title><link>${base}/blog/</link><description>An unhurried look at design, tools and the open web.</description>${items.join('')}</channel></rss>`;
}

let plainExtra = false;

function plain(base: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Plain Observations — notes on the web</title><meta property="og:site_name" content="Plain Observations"><meta name="description" content="A hand-made site with no RSS feed at all."><link rel="icon" href="/img/plain-one"></head><body>
<nav><a href="/">Home</a><a href="/about">About</a><a href="/tags/design">Design</a></nav><main class="listing">
<article><h2><a href="${base}/articles/plain-one">A long thoughtful article about local-first reading tools</a></h2><p>Why keeping your feeds in a file on your own disk changes how you read.</p><time datetime="${new Date(Date.now() - 12 * 3_600_000).toISOString()}">Today</time><img src="/img/plain-one" alt=""></article>
<article><h2><a href="${base}/articles/plain-two">Designing calm notifications for an always-on news cycle</a></h2><p>Fewer badges, slower rhythms, and channels instead of algorithms.</p><time datetime="${new Date(Date.now() - 28 * 3_600_000).toISOString()}">Today</time><img src="/img/plain-two" alt=""></article>
<article><h2><a href="${base}/articles/plain-three">What a hundred small blogs can teach us about the open web</a></h2><p>A tour of personal sites that still publish RSS and Atom feeds.</p><time datetime="${new Date(Date.now() - 50 * 3_600_000).toISOString()}">Yesterday</time></article>
${plainExtra ? `<article><h2><a href="${base}/articles/web-fresh">A brand new essay published after the first check</a></h2><p>This article showed up on a later refresh, proving the watcher notices new links.</p><time datetime="${new Date().toISOString()}">Today</time></article>` : ''}
</main></body></html>`;
}

function custom(base: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Odd Markup Weekly</title><meta name="description" content="Strange class names, good writing."></head><body><main>
<div class="post"><h3 class="headline"><a class="permalink" href="${base}/articles/odd-one">Oddly marked up article number one</a></h3><p class="blurb">A summary hidden inside an unusual class name.</p><time datetime="${new Date(Date.now() - 30 * 3_600_000).toISOString()}">Today</time><img class="thumb" src="/img/odd-one" alt=""></div>
<div class="post"><h3 class="headline"><a class="permalink" href="${base}/articles/odd-two">Oddly marked up article number two</a></h3><p class="blurb">Another summary that auto-detection would miss.</p><time datetime="${new Date(Date.now() - 54 * 3_600_000).toISOString()}">Yesterday</time><img class="thumb" src="/img/odd-two" alt=""></div>
</main></body></html>`;
}

function serveImage(res: ServerResponse, slug: string) {
  res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=3600' });
  res.end(image(slug));
}

function listen(port: number, handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const server = createServer(handler);
  return new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
}

await listen(4599, (req, res) => {
  const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
  const base = baseUrl(req);
  const html = (body: string) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(body);
  };
  if (path.startsWith('/img/')) return serveImage(res, path.slice(5));
  if (path === '/blog/' || path === '/blog') return html(`<!doctype html><html><head><title>Fieldnotes</title><link rel="alternate" type="application/rss+xml" title="Fieldnotes RSS" href="/feed.xml"></head><body><a href="/feed.xml">RSS</a></body></html>`);
  if (path === '/feed.xml') {
    res.writeHead(200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
    return res.end(rss(base));
  }
  if (path.startsWith('/articles/')) {
    const title = decodeURIComponent(path.slice(10)).split('-').map((word) => word[0]?.toUpperCase() + word.slice(1)).join(' ');
    return html(article(title, 'personal-web'));
  }
  res.writeHead(404).end('not found');
});

await listen(4600, (req, res) => {
  const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
  const base = baseUrl(req);
  if (path.startsWith('/img/')) return serveImage(res, path.slice(5));
  if (path === '/plain/' || path === '/plain') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(plain(base));
  }
  if (path === '/refresh/plain') {
    plainExtra = true;
    res.writeHead(200).end('ok');
    return;
  }
  if (path.startsWith('/articles/')) {
    const slug = path.slice(10);
    const titles: Record<string, string> = { 'plain-one': 'A long thoughtful article about local-first reading tools', 'plain-two': 'Designing calm notifications for an always-on news cycle', 'plain-three': 'What a hundred small blogs can teach us about the open web', 'web-fresh': 'A brand new essay published after the first check' };
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(article(titles[slug] ?? 'A plain observations essay', slug.startsWith('plain-') ? slug : 'plain-one'));
  }
  res.writeHead(404).end('not found');
});

await listen(4601, (req, res) => {
  const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
  const base = baseUrl(req);
  if (path.startsWith('/img/')) return serveImage(res, path.slice(5));
  if (path === '/custom/' || path === '/custom') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(custom(base));
  }
  res.writeHead(404).end('not found');
});

console.log('Demo fixture sites: http://127.0.0.1:4599/blog/  http://127.0.0.1:4600/plain/  http://127.0.0.1:4601/custom/');
