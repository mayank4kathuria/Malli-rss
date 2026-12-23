import { createServer, type Server } from 'node:http';

export interface FixtureState {
  extraRssItem: boolean;
  extraWebItem: boolean;
  hits: Record<string, number>;
}

export interface FixtureServer {
  base: string;
  plainBase: string;
  customBase: string;
  state: FixtureState;
  close: () => Promise<void>;
}

function longText(topic: string): string {
  return (
    `This is a full article about ${topic}. ` +
    'Local-first software keeps your reading history on hardware you control, which makes it fast, private and dependable even when the network is slow. '.repeat(4) +
    'In this section we look at how feeds are stored, how read states are remembered, and why plain files and databases outlast subscriptions. '.repeat(4)
  );
}

function articlePage(title: string, topic: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title} — Fixture Journal</title>
<meta property="og:title" content="${title}">
<meta property="og:description" content="A thorough look at ${topic} and why it matters for people who read on the web.">
<meta property="og:image" content="/images/hero.jpg">
</head><body>
<header><nav><a href="/">Home</a> <a href="/about">About</a></nav></header>
<main><article>
<h1>${title}</h1>
<p class="byline">By Rhea Kapoor</p>
<p>${longText(topic)}</p>
<h2>Why it matters</h2>
<p>${longText('calm reading')}</p>
<p>${longText('owning your data')}</p>
<ul><li>Feeds stay readable offline.</li><li>No account is required.</li></ul>
<blockquote>Reading is a practice of attention, not a race through notifications.</blockquote>
<p>${longText('the open web')}</p>
</article></main>
<footer>Fixture Journal footer</footer>
</body></html>`;
}

function rss(base: string, withExtra: boolean): string {
  const extra = withExtra
    ? `<item><title>The newest story just arrived</title><link>${base}/articles/fresh</link><guid>malli-4</guid><pubDate>Tue, 22 Dec 2026 09:00:00 GMT</pubDate><description>A brand new item fetched after a refresh.</description></item>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>
<title>Fixture Journal</title><link>${base}/blog/</link><description>Notes on the open web and calm software.</description>
<item><title>Local-first reading, explained</title><link>${base}/articles/full-story</link><guid>malli-1</guid><pubDate>Mon, 21 Dec 2026 10:00:00 GMT</pubDate><description><![CDATA[<p>A short feed summary about keeping your reading list on your own machine.</p>]]></description><content:encoded><![CDATA[<p>Feed-only version of the story.</p>]]></content:encoded></item>
<item><title>Why RSS still matters in 2026</title><link>${base}/articles/rss-still-matters</link><guid>malli-2</guid><pubDate>Sun, 20 Dec 2026 08:30:00 GMT</pubDate><description><![CDATA[<p>The humble feed format refuses to die, and that is a good thing for readers.</p>]]></description></item>
<item><title>A quiet guide to feed filters</title><link>${base}/articles/quiet-filters</link><guid>malli-3</guid><pubDate>Sat, 19 Dec 2026 18:15:00 GMT</pubDate><description><![CDATA[<p>Unread, bookmarked, read later: three simple states that make a reading queue calm.</p>]]></description></item>
${extra}
</channel></rss>`;
}

function atom(base: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>Atom Fixture</title><subtitle>An Atom sample feed</subtitle><link href="${base}/blog/" rel="alternate"/><link href="${base}/atom.xml" rel="self"/><icon>${base}/icon.png</icon><updated>2026-12-21T10:00:00Z</updated><id>${base}/atom.xml</id>
<entry><title>Atom entry one</title><link href="${base}/articles/atom-one" rel="alternate"/><id>atom-1</id><published>2026-12-21T09:00:00Z</published><updated>2026-12-21T09:30:00Z</updated><summary>Short summary for the Atom entry.</summary><content type="html">&lt;p&gt;Full Atom content for the first entry.&lt;/p&gt;</content><author><name>Ishaan Rao</name></author></entry>
<entry><title>Atom entry two</title><link href="${base}/articles/atom-two" rel="alternate"/><id>atom-2</id><published>2026-12-20T09:00:00Z</published><updated>2026-12-20T09:00:00Z</updated><summary>Another Atom summary.</summary></entry>
</feed>`;
}

function jsonFeed(base: string): string {
  return JSON.stringify({
    version: 'https://jsonfeed.org/version/1.1',
    title: 'JSON Fixture',
    home_page_url: `${base}/blog/`,
    feed_url: `${base}/json-feed.json`,
    description: 'A JSON Feed sample',
    icon: `${base}/icon.png`,
    items: [
      {
        id: 'json-1',
        url: `${base}/articles/json-one`,
        title: 'JSON Feed item one',
        content_html: '<p>Hello from a JSON Feed item with real content.</p>',
        summary: 'A brief summary of the JSON item.',
        date_published: '2026-12-21T11:00:00Z',
        authors: [{ name: 'Maya Lin' }],
        image: `${base}/images/json.jpg`,
      },
      {
        id: 'json-2',
        url: `${base}/articles/json-two`,
        title: 'JSON Feed item two',
        content_text: 'Plain text content for the second JSON Feed item.',
        date_published: '2026-12-19T11:00:00Z',
      },
    ],
  });
}

function plainSite(base: string, withExtra: boolean): string {
  const extra = withExtra
    ? `<article class="post"><h2><a href="${base}/articles/web-fresh">A freshly published web article about slow software</a></h2><p>This article appeared after the first scrape of the page.</p><time datetime="2026-12-22T08:00:00Z">Dec 22</time><img src="/images/web-fresh.jpg" alt=""></article>`
    : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>Plain Observations — notes on the web</title>
<meta property="og:site_name" content="Plain Observations"><meta name="description" content="A hand-made site with no RSS feed at all.">
<link rel="icon" href="/favicon.ico"></head><body>
<nav><a href="/">Home</a><a href="/about">About</a><a href="/tags/design">Design</a></nav>
<main>
<article><h2><a href="${base}/articles/plain-one">A long thoughtful article about local-first reading tools</a></h2><p>Why keeping your feeds in a file on your own disk changes how you read.</p><time datetime="2026-12-21T09:00:00Z">Dec 21</time><img src="/images/plain-one.jpg" alt=""></article>
<article><h2><a href="${base}/articles/plain-two">Designing calm notifications for an always-on news cycle</a></h2><p>Fewer badges, slower rhythms, and channels instead of algorithms.</p><time datetime="2026-12-20T09:00:00Z">Dec 20</time><img src="/images/plain-two.jpg" alt=""></article>
<article><h2><a href="${base}/articles/plain-three">What a hundred small blogs can teach us about the open web</a></h2><p>A tour of personal sites that still publish RSS and Atom feeds.</p><time datetime="2026-12-19T09:00:00Z">Dec 19</time></article>
${extra}
</main><footer><a href="/privacy">Privacy</a></footer></body></html>`;
}

function customSite(base: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Odd Markup Weekly</title><meta name="description" content="Strange class names, good writing."></head><body>
<nav><a href="/">Home</a></nav><main>
<div class="post"><h3 class="headline"><a class="permalink" href="${base}/articles/odd-one">Oddly marked up article number one</a></h3><p class="blurb">A summary hidden inside an unusual class name.</p><time datetime="2026-12-18T10:00:00Z">Dec 18</time><img class="thumb" src="/images/odd-one.jpg" alt=""></div>
<div class="post"><h3 class="headline"><a class="permalink" href="${base}/articles/odd-two">Oddly marked up article number two</a></h3><p class="blurb">Another summary that auto-detection would miss.</p><time datetime="2026-12-17T10:00:00Z">Dec 17</time><img class="thumb" src="/images/odd-two.jpg" alt=""></div>
</main></body></html>`;
}

async function listen(handler: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void): Promise<{ server: Server; base: string }> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { server, base: `http://127.0.0.1:${port}` };
}

export async function startFixtureServer(): Promise<FixtureServer> {
  const state: FixtureState = { extraRssItem: false, extraWebItem: false, hits: {} };

  const main = await listen((req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    state.hits[path] = (state.hits[path] ?? 0) + 1;
    const base = `http://${req.headers.host}`;
    const send = (status: number, type: string, body: string) => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(body);
    };
    if (path === '/blog/' || path === '/blog') {
      return send(200, 'text/html; charset=utf-8', `<!doctype html><html><head><title>Fixture Journal</title><link rel="alternate" type="application/rss+xml" title="RSS" href="/feed.xml"></head><body><a href="/feed.xml">RSS</a></body></html>`);
    }
    if (path === '/feed.xml') return send(200, 'application/rss+xml; charset=utf-8', rss(base, state.extraRssItem));
    if (path === '/atom.xml') return send(200, 'application/atom+xml; charset=utf-8', atom(base));
    if (path === '/json-feed.json') return send(200, 'application/feed+json; charset=utf-8', jsonFeed(base));
    if (path === '/articles/missing') return send(404, 'text/html; charset=utf-8', '<html><body>Not found</body></html>');
    if (path.startsWith('/articles/')) {
      const slug = path.slice('/articles/'.length);
      const title = slug.split('-').map((w) => w[0]?.toUpperCase() + w.slice(1)).join(' ');
      return send(200, 'text/html; charset=utf-8', articlePage(title, slug.replace(/-/g, ' ')));
    }
    return send(404, 'text/html; charset=utf-8', '<html><body>Not found</body></html>');
  });

  const plain = await listen((req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    state.hits[path] = (state.hits[path] ?? 0) + 1;
    const base = `http://${req.headers.host}`;
    const send = (status: number, type: string, body: string) => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(body);
    };
    if (path === '/plain/' || path === '/plain') return send(200, 'text/html; charset=utf-8', plainSite(base, state.extraWebItem));
    if (path.startsWith('/articles/')) {
      const slug = path.slice('/articles/'.length);
      const title = slug.split('-').map((w) => w[0]?.toUpperCase() + w.slice(1)).join(' ');
      return send(200, 'text/html; charset=utf-8', articlePage(title, slug.replace(/-/g, ' ')));
    }
    return send(404, 'text/html; charset=utf-8', '<html><body>Not found</body></html>');
  });

  const custom = await listen((req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    const base = `http://${req.headers.host}`;
    const send = (status: number, type: string, body: string) => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(body);
    };
    if (path === '/custom/' || path === '/custom') return send(200, 'text/html; charset=utf-8', customSite(base));
    return send(404, 'text/html; charset=utf-8', '<html><body>Not found</body></html>');
  });

  return {
    base: main.base,
    plainBase: plain.base,
    customBase: custom.base,
    state,
    close: async () => {
      await Promise.all([main, plain, custom].map(({ server }) => new Promise<void>((resolve) => server.close(() => resolve()))));
    },
  };
}
