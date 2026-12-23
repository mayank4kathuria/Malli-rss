import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Db } from './db';
import { getSetting, setSetting } from './db';

const PASSWORD_KEY = 'auth_password';
const SESSION_COOKIE = 'malli_session';
const SESSION_DAYS = 30;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  try {
    const expected = Buffer.from(hash, 'hex');
    const actual = scryptSync(password, salt, expected.length);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function passwordProblem(password: string): string | null {
  if (typeof password !== 'string' || password.length < 8) return 'Use at least 8 characters for your password.';
  if (password.length > 200) return 'That password is too long.';
  return null;
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function isSetupRequired(db: Db): boolean {
  return !getSetting(db, PASSWORD_KEY);
}

export function createSession(db: Db, c: Context, label = 'device'): void {
  const token = randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  db.prepare('INSERT INTO sessions (token_hash, created_at, expires_at, label) VALUES (?, ?, ?, ?)').run(
    tokenHash(token),
    now.toISOString(),
    expires.toISOString(),
    label.slice(0, 80),
  );
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now.toISOString());
  const secure = requestIsHttps(c);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure,
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export function requestIsHttps(c: Context): boolean {
  if (process.env.COOKIE_SECURE === '1') return true;
  if (process.env.COOKIE_SECURE === '0') return false;
  const proto = c.req.header('x-forwarded-proto');
  if (proto) return proto.split(',')[0].trim() === 'https';
  return c.req.url.startsWith('https://');
}

export function clearSession(db: Db, c: Context): void {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
}

export function isAuthenticated(db: Db, c: Context): boolean {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return false;
  const row = db.prepare('SELECT expires_at FROM sessions WHERE token_hash = ?').get(tokenHash(token)) as
    | { expires_at: string }
    | undefined;
  if (!row) return false;
  if (Date.parse(row.expires_at) <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
    return false;
  }
  return true;
}

export function revokeAllSessions(db: Db): void {
  db.prepare('DELETE FROM sessions').run();
}

export function setPassword(db: Db, password: string): void {
  setSetting(db, PASSWORD_KEY, hashPassword(password));
}

export function checkPassword(db: Db, password: string): boolean {
  const stored = getSetting(db, PASSWORD_KEY);
  if (!stored) return false;
  return verifyPassword(password, stored);
}

/** Small in-memory throttle for failed login/setup attempts, keyed by client address. */
export class LoginThrottle {
  private attempts = new Map<string, { count: number; resetAt: number }>();

  check(key: string, now = Date.now()): boolean {
    const entry = this.attempts.get(key);
    if (!entry) return true;
    if (entry.resetAt <= now) {
      this.attempts.delete(key);
      return true;
    }
    return entry.count < 10;
  }

  fail(key: string, now = Date.now()): void {
    const entry = this.attempts.get(key);
    if (!entry || entry.resetAt <= now) {
      this.attempts.set(key, { count: 1, resetAt: now + 15 * 60_000 });
    } else {
      entry.count += 1;
    }
  }

  succeed(key: string): void {
    this.attempts.delete(key);
  }
}

export function clientKey(c: Context): string {
  const forwarded = c.req.header('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  const real = c.req.header('x-real-ip');
  if (real) return real.trim();
  return 'local';
}
