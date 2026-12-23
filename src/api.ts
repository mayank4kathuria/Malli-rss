import type {
  ArticleResponse,
  AuthStatus,
  CreateSourceInput,
  DiscoverResult,
  Filter,
  ItemDTO,
  ItemsResponse,
  SelectorConfig,
  SourceDTO,
  SourcesResponse,
  Stats,
} from '../shared/types';

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type UnauthorizedHandler = () => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

async function request<T>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { 'X-Requested-With': 'malli' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new ApiError('Cannot reach the Malli server. Check that it is running.', 0);
  }
  let payload: any = null;
  const text = await res.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!res.ok) {
    const message = typeof payload?.error === 'string' ? payload.error : `Request failed (HTTP ${res.status}).`;
    if (res.status === 401 && !path.startsWith('/api/auth/login') && !path.startsWith('/api/auth/setup') && !path.startsWith('/api/auth/password')) {
      unauthorizedHandler?.();
    }
    throw new ApiError(message, res.status);
  }
  return payload as T;
}

export interface ItemsQuery {
  sourceId?: number | null;
  filter: Filter;
  cursor?: string;
  limit?: number;
  keepId?: number | null;
}

export interface SourcePatch {
  name?: string;
  feedUrl?: string;
  refreshMinutes?: number;
  active?: boolean;
  selectors?: SelectorConfig | null;
}

export interface RefreshPayload {
  source?: SourceDTO | null;
  refresh?: { sourceId: number; name: string; added: number; updated: number; skipped: number; error?: string; notModified?: boolean };
  error?: string;
}

export interface PatchResult {
  item: ItemDTO;
  counts: StatsCounts;
  stats: Stats;
  source: SourceDTO;
}

type StatsCounts = { all: number; unread: number; read: number; bookmarked: number; readLater: number };

export const api = {
  authStatus: () => request<AuthStatus>('/api/auth/status'),
  setup: (password: string) => request<AuthStatus>('/api/auth/setup', { method: 'POST', body: { password } }),
  login: (password: string) => request<AuthStatus>('/api/auth/login', { method: 'POST', body: { password } }),
  logout: () => request<{ ok: true }>('/api/auth/logout', { method: 'POST', body: {} }),
  changePassword: (current: string, next: string) => request<{ ok: true }>('/api/auth/password', { method: 'POST', body: { current, next } }),

  sources: () => request<SourcesResponse>('/api/sources'),
  discover: (url: string, options: { mode?: 'auto' | 'web'; selectors?: SelectorConfig | null } = {}) =>
    request<DiscoverResult>('/api/discover', { method: 'POST', body: { url, ...options } }),
  createSource: (input: CreateSourceInput) =>
    request<{ source: SourceDTO; refresh: NonNullable<RefreshPayload['refresh']> }>('/api/sources', { method: 'POST', body: input }),
  updateSource: (id: number, patch: SourcePatch) => request<RefreshPayload>(`/api/sources/${id}`, { method: 'PATCH', body: patch }),
  deleteSource: (id: number) => request<{ ok: true }>(`/api/sources/${id}`, { method: 'DELETE' }),
  refreshSource: (id: number) => request<RefreshPayload>(`/api/sources/${id}/refresh`, { method: 'POST', body: {} }),
  refreshAll: () =>
    request<{ results: NonNullable<RefreshPayload['refresh']>[]; sources: SourceDTO[]; stats: Stats }>('/api/refresh', { method: 'POST', body: {} }),

  items: (query: ItemsQuery) => {
    const params = new URLSearchParams();
    if (query.sourceId != null) params.set('sourceId', String(query.sourceId));
    params.set('filter', query.filter);
    if (query.cursor) params.set('cursor', query.cursor);
    if (query.limit) params.set('limit', String(query.limit));
    if (query.keepId != null) params.set('keepId', String(query.keepId));
    return request<ItemsResponse>(`/api/items?${params.toString()}`);
  },
  article: (id: number, options: { signal?: AbortSignal; retry?: boolean } = {}) =>
    request<ArticleResponse>(`/api/items/${id}${options.retry ? '?retry=1' : ''}`, { signal: options.signal }),
  patchItem: (id: number, patch: { read?: boolean; bookmarked?: boolean; readLater?: boolean }) =>
    request<PatchResult>(`/api/items/${id}`, { method: 'PATCH', body: patch }),
  markAllRead: (sourceId?: number | null) =>
    request<{ marked: number; stats: Stats; sources: SourceDTO[] }>('/api/items/read-all', { method: 'POST', body: { sourceId: sourceId ?? null } }),
};
