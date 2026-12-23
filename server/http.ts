import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export class FetchError extends Error {}

export interface SafeResponse {
  status: number;
  headers: Headers;
  finalUrl: string;
  body: string;
}

const USER_AGENT = 'MalliRSS/1.0 (local feed reader; +https://github.com/local/malli-rss)';

export function allowPrivateFetch(): boolean {
  return process.env.ALLOW_PRIVATE_FETCH === '1';
}

export function normalizeUrl(input: string): string {
  let raw = input.trim();
  if (!raw) throw new FetchError('Enter a website or feed URL.');
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchError('That does not look like a valid URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new FetchError('Only http:// and https:// URLs are supported.');
  }
  url.hash = '';
  return url.href;
}

export function resolveUrl(base: string, href: string): string | null {
  try {
    const url = new URL(href, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIPv6(ip: string): boolean {
  const value = ip.toLowerCase().split('%')[0];
  if (value === '::' || value === '::1') return true;
  if (value.startsWith('::ffff:')) {
    const v4 = value.slice(7);
    if (isIP(v4) === 4) return isPrivateIPv4(v4);
  }
  return value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') || value.startsWith('feb') || value.startsWith('ff');
}

export async function assertPublicTarget(url: URL): Promise<void> {
  if (allowPrivateFetch()) return;
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new FetchError('Private and local network addresses are blocked. Set ALLOW_PRIVATE_FETCH=1 to allow them.');
  }
  const literal = isIP(host);
  if (literal === 4 && isPrivateIPv4(host)) {
    throw new FetchError('Private and local network addresses are blocked. Set ALLOW_PRIVATE_FETCH=1 to allow them.');
  }
  if (literal === 6 && isPrivateIPv6(host)) {
    throw new FetchError('Private and local network addresses are blocked. Set ALLOW_PRIVATE_FETCH=1 to allow them.');
  }
  if (literal) return;
  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new FetchError(`Could not resolve ${host}. Check the address and your connection.`);
  }
  if (addresses.some((a) => (a.family === 4 ? isPrivateIPv4(a.address) : isPrivateIPv6(a.address)))) {
    throw new FetchError('That hostname resolves to a private network address, which is blocked.');
  }
}

async function readLimited(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > maxBytes) throw new FetchError(`Response is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`);
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new FetchError(`Response is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`);
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
}

export interface FetchOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  redirects?: number;
}

/** Fetch with SSRF checks, timeout and a response-size cap. Non-2xx statuses are returned, not thrown. */
export async function safeFetch(inputUrl: string, opts: FetchOptions = {}): Promise<SafeResponse> {
  const maxRedirects = opts.redirects ?? 4;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const maxBytes = opts.maxBytes ?? 5 * 1024 * 1024;
  let current = normalizeUrl(inputUrl);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = new URL(current);
    await assertPublicTarget(parsed);
    let res: Response;
    try {
      res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml, application/json, text/html;q=0.9, */*;q=0.5',
          'Accept-Language': 'en-US,en;q=0.8',
          ...opts.headers,
        },
      });
    } catch (error) {
      const name = (error as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new FetchError('The site took too long to respond.');
      throw new FetchError(`Could not reach the site: ${(error as Error)?.message ?? 'network error'}`);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return { status: res.status, headers: res.headers, finalUrl: current, body: '' };
      if (hop === maxRedirects) throw new FetchError('Too many redirects.');
      current = resolveUrl(current, location) ?? (() => { throw new FetchError('The site redirected to an unsupported URL.'); })();
      continue;
    }

    const body = res.status >= 200 && res.status < 300 ? await readLimited(res, maxBytes) : '';
    return { status: res.status, headers: res.headers, finalUrl: current, body };
  }
  throw new FetchError('Too many redirects.');
}
