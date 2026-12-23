# Malli RSS

**Your feeds, as channels.** A local-first, single-user RSS reader that looks and feels a little like a chat app: every source is a channel, every story is a message, and clicking a story opens the full article in a side panel.

Built with React + Vite + TypeScript on the front, Hono + Node on the back, and a single SQLite file for storage. No account, no cloud, no plan, no storage quota.

## Features

- **Discord-style reading room** — a smart-view rail (All, Unread, Bookmarked, Read later), a channel sidebar for your sources, a chat-style feed, and a full-article side drawer.
- **News as messages, newest at the bottom** — source, relative time, headline, excerpt, optional lead image, unread marker, and quick actions (read/unread, bookmark, read later). A channel opens on its latest page just like a chat; scrolling upward loads older pages of 40 automatically (via the same cursor API) while keeping your place in the conversation.
- **Full article previews** — clicking an item opens a side panel with the complete article. Malli extracts the readable text with Mozilla Readability, sanitizes it, stores it locally and caches it after the first load. If extraction fails, the feed's own version is shown with a clear notice and a link to the original.
- **Add, edit, pause and delete sources** — rename channels, change the feed/page URL, change the check interval, pause automatic checks, edit selectors, or delete a source together with its stored items.
- **Feeds, found automatically** — paste a website or feed URL. Malli detects RSS, Atom, RDF and JSON Feed, checks `<link rel="alternate">` hints and common feed paths, and previews the latest items before you save.
- **No feed? Watch the page instead** — if a site has no feed, Malli detects article links on the page itself (JSON-LD, `<article>` elements, then repeated-link heuristics). If auto-detection needs help, optional CSS selectors for container/title/link/summary/date/image can be tested live before saving.
- **Filters and states** — All, Unread, Bookmarked and Read later, globally or scoped to one channel, with counts; mark one item read/unread or mark all read in the current scope. Unread items stay visible while their preview is open and disappear when you close it, so the list never jumps under your cursor.
- **Dark mode by default** — plus a light theme, remembered per device. The rail stays dark so the room keeps its shape in either theme.
- **Local storage without an app quota** — items, read states, bookmarks, source definitions and cached article HTML all live in one SQLite database on your disk. Nothing is pruned automatically.
- **Multi-device, single user** — one password protects the workspace; sessions are cookie-based, so your phone and laptop can use the same server and stay in sync. Live updates arrive over Server-Sent Events; open tabs also refresh on focus and every 60 seconds.
- **Responsive** — the sidebar slides in on tablets and phones, the article drawer becomes a full-screen reader, and item actions stay reachable on touch screens.

## Quick start

Requirements: Node.js 22.12 or newer (developed on Node 26) and npm. Malli uses the built-in `node:sqlite` module, so there is no native SQLite add-on to compile.

```bash
npm install
npm run dev
```

- UI: http://localhost:5173
- API (proxied by Vite): http://127.0.0.1:8787

On first launch Malli asks you to create a password (8+ characters). It is hashed with scrypt and stored in the database.

### Production mode

```bash
npm run build
npm start
```

Zero-dependency-config production: Hono serves the built frontend from `dist/client` and the API on http://127.0.0.1:8787. To change port/host:

```bash
PORT=9000 HOST=127.0.0.1 npm start
```

## Using it from your phone and laptop

Malli is a single-user server. Keep it bound to localhost and put an HTTPS tunnel or mesh in front of it rather than exposing it directly to the internet.

Recommended: run Malli on `127.0.0.1:8787` and publish it inside your Tailscale network with `tailscale serve`, pointing at `http://127.0.0.1:8787`. Tailscale gives your devices a private HTTPS address; `X-Forwarded-Proto: https` makes the session cookie `Secure` automatically. If a TLS proxy in front of Malli does not send that header, set `COOKIE_SECURE=1`.

For a trusted home LAN without a proxy you can bind to all interfaces:

```bash
HOST=0.0.0.0 npm start
```

Then open `http://<your-computer-ip>:8787` from the other device. Traffic is plain HTTP in that setup, so only use it on a network you trust. Do not port-forward Malli to the public internet without TLS and an authentication-aware reverse proxy.

Each browser signs in separately; sessions last 30 days. Changing the password invalidates all existing sessions and signs the current device back in. Restarting the server does not sign devices out.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8787` | HTTP port |
| `HOST` | `127.0.0.1` | Interface to bind. Use `0.0.0.0` for LAN or a Tailscale interface address |
| `MALLI_DB` | `./data/malli.db` | SQLite database path |
| `COOKIE_SECURE` | auto | Force `Secure` on the session cookie (`1`) or off (`0`). By default follows `X-Forwarded-Proto` / HTTPS |
| `ALLOW_PRIVATE_FETCH` | unset | Set to `1` to let Malli fetch feeds/pages on private/loopback addresses (self-hosted feeds, local testing). Off by default for SSRF safety |
| `NODE_ENV` | — | Set to `production` by `npm start` |

## Storage and backups

- Default database: `data/malli.db` (plus `-wal` and `-shm` while running in WAL mode). Override with `MALLI_DB`.
- **There is no app-level limit and no automatic deletion.** Items, article caches and flags grow with your reading. The only ceiling is free disk space.
- Remote images are linked, not downloaded, so they take no local space (and may disappear if the original site removes them).
- To back up, stop Malli and copy `data/malli.db` (and any `-wal`/`-shm` files), or use SQLite's `.backup` command while it runs.
- To start fresh, stop Malli and remove the database file. To reset only the password, stop Malli and delete the `auth_password` row from the `settings` table in `data/malli.db` (any SQLite client).
- Deleting a source removes its items, flags and cached article text permanently; the confirmation dialog shows how many stored items will go.

## How fetching works

**Feed sources (RSS / Atom / RDF / JSON Feed):** the scheduler checks due active sources every 25 seconds (at most four per tick). Requests use `If-None-Match` / `If-Modified-Since` when the server supports it. Items are deduplicated per source by feed GUID, or by canonical URL for web sources. Re-fetches update titles/excerpts without resetting read, bookmark or read-later state. Per-source intervals are 5 minutes to 24 hours (default 15 minutes) and can be changed in the source editor. Manual refresh works even when a source is paused.

**Web sources:** Malli fetches the page, extracts article links with the saved selectors or auto-detection, and creates one item per new canonical URL. Unseen links become new items; existing items are left alone. Full article text is extracted lazily when you open an item.

**Full-text extraction:** Readability runs in jsdom with scripts disabled; Open Graph metadata and an `<article>`/`<main>` fallback cover pages Readability dislikes. Output is sanitized server-side with `sanitize-html` (no scripts, styles, iframes, forms, event handlers or `javascript:` URLs; links get `rel="noopener noreferrer nofollow"` and open in a new tab). Relative links and images are resolved against the article URL. The cleaned HTML is stored in SQLite and reused; extraction is retried on demand or after ten minutes.

**Network safety:** only `http`/`https` URLs are fetched. Hostnames that resolve to loopback, link-local or private ranges are blocked unless `ALLOW_PRIVATE_FETCH=1`. Redirects are re-validated at each hop; timeouts are 12–15 seconds and response bodies are capped at 4–5 MB. A custom User-Agent identifies Malli.

## Known limits

- JavaScript-only sites, login walls and paywalls are not rendered or bypassed. A static HTML page with server-rendered article links is required for web sources. Sites that only render after client-side JS will need a browser-backed fetcher, which is not included.
- Web sources only see links present on the watched page at check time; an item published and removed between checks can be missed.
- Full-text extraction can fail on unusual layouts or non-HTML targets; you still get the feed content when present and a link to the original.
- Because items are unique per source by GUID or URL, cross-source duplicates are not collapsed, and an item whose GUID and URL both change can appear twice. Feed content can be updated by the publisher while read state is kept.
- The app is single-user by design: no per-user libraries, 2FA, OAuth or admin UI. There is no public registration.
- The theme is a per-device preference; read state and sources are shared through the server.
- No PWA service worker/offline app shell, no import/export UI, no search and no OPML import/export yet. Data is still directly accessible in the SQLite file.
- Images are hot-linked with `referrerpolicy="no-referrer"`; some hosts block hot-linking, in which case the broken image is hidden.
- Tests and the UI use local fixtures; the app has only been exercised with the fixture feeds in this repository, not against a broad live-feed corpus.

## Security notes

- Single password, scrypt hashing (random salt, 64-byte key) and constant-time comparison.
- Session tokens are 32 random bytes; only their SHA-256 hashes are stored. Cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` over HTTPS.
- Login/setup attempts are throttled in memory (10 per 15 minutes per client). State resets on restart.
- Mutating API requests require the `X-Requested-With: malli` header in addition to the session cookie, and the app sends no permissive CORS headers.
- All user-supplied article HTML is sanitized server-side; the client inserts only sanitized HTML. A strict Content-Security-Policy is not set by the app — put header-adding rules in your reverse proxy if you want defense in depth.
- URL validation uses DNS lookups before each request. It is good-faith SSRF protection for a single-user tool, not a hardened multi-tenant fetcher.

## Project layout

```
malli-rss/
├─ server/
│  ├─ index.ts              # entry point, static serving, graceful shutdown
│  ├─ app.ts                # Hono API routes, auth middleware, SSE
│  ├─ auth.ts               # password hashing, sessions, throttling
│  ├─ db.ts                 # SQLite schema and connection
│  ├─ http.ts               # SSRF-aware fetch, timeouts, size limits
│  ├─ sanitize.ts           # HTML sanitizer + relative URL rewriting
│  ├─ queries.ts            # DTO mapping, counts and stats
│  └─ services/
│     ├─ discovery.ts       # feed discovery + web fallback
│     ├─ feeds.ts           # RSS/Atom/RDF/JSON Feed normalization
│     ├─ scrape.ts          # selectors, JSON-LD, article and heuristic scraping
│     ├─ extract.ts         # Readability + fallback extraction
│     └─ refresh.ts         # scheduler, upserts, dedupe, cache
├─ src/
│  ├─ App.tsx               # auth gate + theme
│  ├─ Workspace.tsx         # shell, feed state, live updates, actions
│  ├─ api.ts                # typed API client
│  ├─ styles.css            # design tokens, dark/light themes, responsive UI
│  └─ components/           # AuthScreen, modals, FeedMessage, ArticleDrawer, ...
├─ shared/types.ts          # API DTO contracts
├─ tests/
│  ├─ server.test.ts        # integration/unit tests against local fixtures
│  ├─ fixtures.ts           # in-process fixture servers
│  ├─ demo-fixture.ts       # optional demo sites for visual checks
│  └─ visual-check.mjs      # Playwright walkthrough/screenshot script
├─ public/                  # favicon + web manifest
└─ data/                    # created at runtime (gitignored)
```

## Testing

```bash
npm test          # 7 integration/unit tests (auth, discovery, RSS, web scrape, extraction, sanitize)
npm run typecheck
npm run build
```

The tests use in-process HTTP fixtures and `ALLOW_PRIVATE_FETCH=1` (set inside the test file) with an in-memory SQLite database. They cover password setup/login/session revocation, feed discovery (RSS/Atom/JSON), web detection and selectors, dedupe/pagination/filter/state flows, source edit/pause/delete, extraction caching and failure fallback, and HTML sanitization.

For a manual browser walkthrough with screenshots, start the demo fixture sites and a fresh app instance, then run the Playwright script:

```bash
npx tsx tests/demo-fixture.ts &                                  # ports 4599-4601
ALLOW_PRIVATE_FETCH=1 MALLI_DB=/tmp/malli-visual/malli.db npm start &
node tests/visual-check.mjs                                      # writes .screenshots/
```

Requires `npx playwright install chromium` once. The script creates the password, adds an RSS source, a no-RSS site and a selectors site, opens article previews, exercises bookmark/read-later/unread filters, edits and deletes a source, switches themes and captures mobile views. The `.screenshots/` output is disposable.

## API sketch

All routes except auth status/setup/login require a session cookie. Mutating routes also require `X-Requested-With: malli`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/auth/status` | Setup/authentication state |
| `POST` | `/api/auth/setup`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/password` | Account lifecycle |
| `GET` | `/api/sources` | Sources with unread counts + global stats |
| `POST` | `/api/discover` | Preview a URL as a feed or web source; test selectors with `mode: "web"` |
| `POST` | `/api/sources` | Create a source and fetch it immediately |
| `PATCH` / `DELETE` | `/api/sources/:id` | Edit/pause/delete; URL or selector changes refetch |
| `POST` | `/api/sources/:id/refresh`, `/api/refresh` | Manual refresh |
| `GET` | `/api/items` | Cursor-paginated items: `sourceId`, `filter`, `cursor`, `limit`, `keepId` |
| `GET` | `/api/items/:id` | Item + full article content (`?retry=1` forces a new extraction attempt) |
| `PATCH` | `/api/items/:id` | Set `read`, `bookmarked`, `readLater` booleans |
| `POST` | `/api/items/read-all` | Mark all unread in a source (or everything) as read |
| `GET` | `/api/events` | Server-Sent Events for refreshes and source changes |

`filter` is one of `all`, `unread`, `bookmarked`, `readLater`.
