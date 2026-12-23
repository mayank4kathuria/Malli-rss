import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Bookmark,
  Check,
  CheckCheck,
  CircleDot,
  Clock3,
  Database,
  Inbox,
  Info,
  LoaderCircle,
  LogOut,
  Menu,
  Moon,
  Plus,
  Radio,
  RotateCw,
  Rss,
  Settings2,
  Sun,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { Counts, Filter, ItemDTO, SourceDTO, Stats } from '../shared/types';
import { api, ApiError } from './api';
import { ArticleDrawer } from './components/ArticleDrawer';
import { BrandMark } from './components/BrandMark';
import { FeedMessage } from './components/FeedMessage';
import { AddSourceModal, EditSourceModal, type RefreshPayloadLike } from './components/SourceModals';
import { SourceIcon } from './components/SourceIcon';
import { dayKey, dayLabel, hostOf, intervalLabel, timeAgo } from './utils';

const EMPTY_COUNTS: Counts = { all: 0, unread: 0, read: 0, bookmarked: 0, readLater: 0 };
const EMPTY_STATS: Stats = { ...EMPTY_COUNTS, sources: 0 };
const PAGE_SIZE = 40;

const RAIL_ITEMS: Array<{ id: Filter; label: string; icon: LucideIcon }> = [
  { id: 'all', label: 'All items', icon: Inbox },
  { id: 'unread', label: 'Unread', icon: CircleDot },
  { id: 'bookmarked', label: 'Bookmarked', icon: Bookmark },
  { id: 'readLater', label: 'Read later', icon: Clock3 },
];

const FILTER_LABELS: Record<Filter, string> = {
  all: 'All',
  unread: 'Unread',
  bookmarked: 'Bookmarked',
  readLater: 'Read later',
};

const FILTERS: Filter[] = ['all', 'unread', 'bookmarked', 'readLater'];

const GLOBAL_TITLES: Record<Filter, string> = {
  all: 'All items',
  unread: 'Unread',
  bookmarked: 'Bookmarked',
  readLater: 'Read later',
};

interface FeedState {
  items: ItemDTO[];
  nextCursor: string | null;
  counts: Counts;
}

const EMPTY_FEED: FeedState = { items: [], nextCursor: null, counts: EMPTY_COUNTS };
const LOAD_OLDER_THRESHOLD = 200;

type ScrollAnchor = { type: 'bottom' } | { type: 'anchor'; id: number; offset: number };

type ToastKind = 'success' | 'error' | 'info';
interface Toast {
  id: number;
  kind: ToastKind;
  text: string;
}

interface Props {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onSignedOut: () => void;
}

function pickCounts(stats: Stats): Counts {
  return { all: stats.all, unread: stats.unread, read: stats.read, bookmarked: stats.bookmarked, readLater: stats.readLater };
}

function matchesFilter(item: ItemDTO, filter: Filter): boolean {
  if (filter === 'unread') return !item.readAt;
  if (filter === 'bookmarked') return Boolean(item.bookmarkedAt);
  if (filter === 'readLater') return Boolean(item.readLaterAt);
  return true;
}

function FeedSkeleton() {
  return (
    <div className="feed-skeleton" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <div className="feed-skeleton-row" key={i}>
          <div className="sk sk-avatar" />
          <div className="feed-skeleton-lines">
            <div className="sk sk-line w-25" />
            <div className="sk sk-line w-70" />
            <div className="sk sk-line w-50" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function Workspace({ theme, onToggleTheme, onSignedOut }: Props) {
  const [sources, setSources] = useState<SourceDTO[]>([]);
  const [sourcesLoaded, setSourcesLoaded] = useState(false);
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [activeSourceId, setActiveSourceId] = useState<number | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [feed, setFeed] = useState<FeedState>(EMPTY_FEED);
  const feedRef = useRef<FeedState>(EMPTY_FEED);
  const [feedLoading, setFeedLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  const [activeItemId, setActiveItemId] = useState<number | null>(null);
  const activeItemRef = useRef<number | null>(null);
  const feedKeyRef = useRef(0);
  const scrollAnchorRef = useRef<ScrollAnchor | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [editingSource, setEditingSource] = useState<SourceDTO | null>(null);
  const [refreshingIds, setRefreshingIds] = useState<Set<number>>(() => new Set());
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  const notify = useCallback((text: string, kind: ToastKind = 'info') => {
    const id = ++toastId.current;
    setToasts((prev) => [...prev.slice(-3), { id, text, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((toast) => toast.id !== id));
    }, 4800);
  }, []);

  const applyFeed = useCallback((next: FeedState) => {
    feedRef.current = next;
    setFeed(next);
  }, []);

  const loadSources = useCallback(async () => {
    try {
      const res = await api.sources();
      setSources(res.sources);
      setStats(res.stats);
    } catch {
      // Auth failures are handled globally; transient network errors are retried by the next poll.
    } finally {
      setSourcesLoaded(true);
    }
  }, []);

  const isNearBottom = useCallback((): boolean => {
    const el = scrollRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  }, []);

  /** Remember the first visible message so prepending older pages never moves what the reader is looking at. */
  const captureScrollAnchor = useCallback((): ScrollAnchor | null => {
    const el = scrollRef.current;
    if (!el) return null;
    const containerTop = el.getBoundingClientRect().top;
    const messages = el.querySelectorAll<HTMLElement>('.feed-message[data-item-id]');
    for (const node of messages) {
      const rect = node.getBoundingClientRect();
      if (rect.bottom > containerTop + 1) {
        const id = Number(node.dataset.itemId);
        if (Number.isFinite(id)) return { type: 'anchor', id, offset: rect.top - containerTop };
      }
    }
    return null;
  }, []);

  const loadFeed = useCallback(
    async (
      mode: 'replace' | 'append' = 'replace',
      opts: { sourceId?: number | null; filter?: Filter; keepId?: number | null; clear?: boolean; merge?: boolean } = {},
    ) => {
      const sourceId = opts.sourceId !== undefined ? opts.sourceId : activeSourceId;
      const activeFilter = opts.filter !== undefined ? opts.filter : filter;
      const keepId = opts.keepId !== undefined ? opts.keepId : activeItemRef.current;
      if (mode === 'append') {
        const cursor = feedRef.current.nextCursor;
        if (!cursor || loadingMoreRef.current) return;
        loadingMoreRef.current = true;
      }
      const key = mode === 'replace' ? ++feedKeyRef.current : feedKeyRef.current;
      if (mode === 'replace') {
        // Only a channel/filter change blanks the list and shows the skeleton. Refreshes,
        // live updates and filter reconciliations keep the current page visible while loading.
        if (opts.clear) {
          setFeedLoading(true);
          applyFeed(EMPTY_FEED);
        }
      } else {
        setLoadingMore(true);
      }
      try {
        const res = await api.items({
          sourceId,
          filter: activeFilter,
          limit: PAGE_SIZE,
          keepId: mode === 'replace' ? keepId : activeItemRef.current,
          cursor: mode === 'append' ? feedRef.current.nextCursor ?? undefined : undefined,
        });
        if (key !== feedKeyRef.current) return;
        if (mode === 'append') {
          // Pages arrive newest → oldest. Older pages are reversed and prepended so the newest
          // item stays at the bottom of the chat while history grows upwards.
          const olderAscending = [...res.items].reverse();
          const existing = feedRef.current.items;
          const seen = new Set(existing.map((item) => item.id));
          const anchor = captureScrollAnchor();
          if (anchor) scrollAnchorRef.current = anchor;
          applyFeed({
            items: [...olderAscending.filter((item) => !seen.has(item.id)), ...existing],
            nextCursor: res.nextCursor,
            counts: res.counts,
          });
        } else if (opts.merge && !opts.clear && feedRef.current.items.length > 0) {
          // Background sync: fold the newest page into everything already loaded so new items
          // appear at the bottom without discarding older pages the reader may be browsing.
          const existing = feedRef.current.items;
          const byId = new Map(existing.map((item) => [item.id, item]));
          for (const item of res.items) byId.set(item.id, item);
          const stamp = (item: ItemDTO) => Date.parse(item.publishedAt ?? item.fetchedAt) || 0;
          const merged = [...byId.values()].sort((a, b) => stamp(a) - stamp(b) || a.id - b.id);
          if (isNearBottom()) scrollAnchorRef.current = { type: 'bottom' };
          applyFeed({ items: merged, nextCursor: feedRef.current.nextCursor, counts: res.counts });
        } else {
          // A fresh channel/filter or a new message at the bottom should land at the latest item
          // when the reader is already at the bottom; readers scrolled up keep their place.
          if (opts.clear || isNearBottom()) scrollAnchorRef.current = { type: 'bottom' };
          applyFeed({ items: [...res.items].reverse(), nextCursor: res.nextCursor, counts: res.counts });
        }
      } catch (err) {
        if (key !== feedKeyRef.current) return;
        if ((err as ApiError)?.status !== 401) notify(err instanceof ApiError ? err.message : 'Could not load items.', 'error');
      } finally {
        if (mode === 'append') {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
        if (key === feedKeyRef.current) setFeedLoading(false);
      }
    },
    [activeSourceId, filter, applyFeed, notify, isNearBottom, captureScrollAnchor],
  );

  // Restore scroll position after the DOM has the new page: pin to the newest message, or
  // keep the previously visible message exactly where it was when older items were prepended.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const anchor = scrollAnchorRef.current;
    if (!el || !anchor) return;
    if (anchor.type === 'bottom') {
      el.scrollTop = el.scrollHeight;
    } else {
      const target = el.querySelector<HTMLElement>(`.feed-message[data-item-id="${anchor.id}"]`);
      if (target) {
        const containerTop = el.getBoundingClientRect().top;
        const currentOffset = target.getBoundingClientRect().top - containerTop;
        el.scrollTop += currentOffset - anchor.offset;
      }
    }
    scrollAnchorRef.current = null;
  }, [feed.items, feedLoading]);

  // Load the next older page automatically as the reader approaches the top of the chat.
  function handleFeedScroll() {
    const el = scrollRef.current;
    if (!el) return;
    if (feedLoading || loadingMoreRef.current || !feedRef.current.nextCursor) return;
    if (el.scrollTop <= LOAD_OLDER_THRESHOLD) {
      void loadFeed('append');
    }
  }

  // Initial data load.
  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  // Reload whenever the channel or filter changes; fresh views land on the latest message.
  useEffect(() => {
    scrollAnchorRef.current = null;
    loadingMoreRef.current = false;
    setLoadingMore(false);
    void loadFeed('replace', { clear: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSourceId, filter]);

  // If the active source disappears (deleted here or on another device), fall back to the global view.
  useEffect(() => {
    if (sourcesLoaded && activeSourceId != null && !sources.some((source) => source.id === activeSourceId)) {
      activeItemRef.current = null;
      setActiveItemId(null);
      setActiveSourceId(null);
      setFilter('all');
    }
  }, [sources, sourcesLoaded, activeSourceId]);

  useEffect(() => {
    activeItemRef.current = activeItemId;
  }, [activeItemId]);

  // Live updates from the server (new items from background refreshes, edits on other devices).
  const reloadRef = useRef<(merge?: boolean) => void>(() => {});
  reloadRef.current = (merge = false) => {
    void loadSources();
    void loadFeed('replace', { merge });
  };
  useEffect(() => {
    const events = new EventSource('/api/events');
    let timer: number | undefined;
    const onUpdate = (event: Event) => {
      let merge = false;
      try {
        merge = JSON.parse((event as MessageEvent).data)?.reason === 'refresh';
      } catch {
        merge = true;
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(() => reloadRef.current(merge), 160);
    };
    events.addEventListener('update', onUpdate);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') reloadRef.current(true);
    }, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') reloadRef.current(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      events.removeEventListener('update', onUpdate);
      events.close();
    };
  }, []);

  const activeSource = useMemo(
    () => (activeSourceId == null ? null : sources.find((source) => source.id === activeSourceId) ?? null),
    [sources, activeSourceId],
  );

  function selectScope(sourceId: number | null, nextFilter: Filter = filter) {
    setSidebarOpen(false);
    if (activeSourceId === sourceId && filter === nextFilter) {
      if (activeItemRef.current != null) {
        activeItemRef.current = null;
        setActiveItemId(null);
        void loadFeed('replace', { keepId: null });
      }
      return;
    }
    activeItemRef.current = null;
    feedKeyRef.current += 1;
    scrollAnchorRef.current = null;
    loadingMoreRef.current = false;
    setLoadingMore(false);
    setActiveItemId(null);
    setFeedLoading(true);
    applyFeed(EMPTY_FEED);
    setFilter(nextFilter);
    setActiveSourceId(sourceId);
  }

  async function handlePatch(itemId: number, patch: { read?: boolean; bookmarked?: boolean; readLater?: boolean }): Promise<ItemDTO | null> {
    try {
      const res = await api.patchItem(itemId, patch);
      setStats(res.stats);
      setSources((prev) => prev.map((source) => (source.id === res.source.id ? res.source : source)));
      const current = feedRef.current;
      const exists = current.items.some((item) => item.id === itemId);
      if (exists) {
        const keepForDrawer = activeItemRef.current === itemId;
        const shouldKeep = matchesFilter(res.item, filter) || keepForDrawer;
        const items = shouldKeep
          ? current.items.map((item) => (item.id === itemId ? res.item : item))
          : current.items.filter((item) => item.id !== itemId);
        const counts =
          activeSourceId === null ? pickCounts(res.stats) : activeSourceId === res.item.sourceId ? res.counts : current.counts;
        applyFeed({ ...current, items, counts });
      }
      return res.item;
    } catch (err) {
      if ((err as ApiError)?.status !== 401) notify(err instanceof ApiError ? err.message : 'Could not update this item.', 'error');
      return null;
    }
  }

  function openItem(item: ItemDTO) {
    activeItemRef.current = item.id;
    setActiveItemId(item.id);
    if (!item.readAt) {
      void handlePatch(item.id, { read: true });
    }
  }

  function closeDrawer() {
    if (activeItemRef.current == null) return;
    activeItemRef.current = null;
    setActiveItemId(null);
    void loadFeed('replace', { keepId: null });
  }

  async function markAllRead() {
    try {
      const res = await api.markAllRead(activeSourceId);
      setSources(res.sources);
      setStats(res.stats);
      await loadFeed('replace');
      notify(res.marked > 0 ? `Marked ${res.marked} item${res.marked === 1 ? '' : 's'} as read.` : 'Nothing left unread here.', 'success');
    } catch (err) {
      if ((err as ApiError)?.status !== 401) notify(err instanceof ApiError ? err.message : 'Could not mark items as read.', 'error');
    }
  }

  async function refreshAll() {
    if (refreshingAll) return;
    setRefreshingAll(true);
    try {
      const res = await api.refreshAll();
      setSources(res.sources);
      setStats(res.stats);
      await loadFeed('replace', { merge: true });
      const added = res.results.reduce((sum, result) => sum + (result.added ?? 0), 0);
      const failed = res.results.filter((result) => result.error);
      if (failed.length > 0) {
        notify(`${failed.length} source${failed.length === 1 ? '' : 's'} failed to refresh. ${failed[0].error ?? ''}`.trim(), 'error');
      } else if (added > 0) {
        notify(`${added} new item${added === 1 ? '' : 's'} fetched.`, 'success');
      } else {
        notify('Everything is up to date.', 'info');
      }
    } catch (err) {
      if ((err as ApiError)?.status !== 401) notify(err instanceof ApiError ? err.message : 'Could not refresh feeds.', 'error');
    } finally {
      setRefreshingAll(false);
    }
  }

  async function refreshCurrent() {
    if (activeSourceId == null) {
      await refreshAll();
      return;
    }
    const source = activeSource;
    if (!source || refreshingIds.has(source.id) || refreshingAll) return;
    setRefreshingIds((prev) => new Set(prev).add(source.id));
    try {
      const res = await api.refreshSource(source.id);
      const refresh = res.refresh;
      if (refresh?.error) {
        notify(`Couldn't refresh #${source.name}: ${refresh.error}`, 'error');
      } else if (refresh && refresh.added > 0) {
        notify(`${refresh.added} new item${refresh.added === 1 ? '' : 's'} in #${source.name}.`, 'success');
      } else {
        notify(`#${source.name} is up to date.`, 'info');
      }
      await loadSources();
      await loadFeed('replace', { merge: true });
    } catch (err) {
      if ((err as ApiError)?.status !== 401) notify(err instanceof ApiError ? err.message : 'Could not refresh this source.', 'error');
    } finally {
      setRefreshingIds((prev) => {
        const next = new Set(prev);
        next.delete(source.id);
        return next;
      });
    }
  }

  function handleCreated(source: SourceDTO, refresh: RefreshPayloadLike) {
    setShowAdd(false);
    void (async () => {
      await loadSources();
      activeItemRef.current = null;
      feedKeyRef.current += 1;
      scrollAnchorRef.current = null;
      loadingMoreRef.current = false;
      setLoadingMore(false);
      setActiveItemId(null);
      setFeedLoading(true);
      applyFeed(EMPTY_FEED);
      setFilter('all');
      setActiveSourceId(source.id);
      if (refresh?.error) {
        notify(`Added #${source.name}, but the first fetch failed: ${refresh.error}`, 'error');
      } else {
        notify(`Added #${source.name}${refresh?.added ? ` · ${refresh.added} item${refresh.added === 1 ? '' : 's'} loaded` : ''}`, 'success');
      }
    })();
  }

  function handleSaved(source: SourceDTO, refresh: RefreshPayloadLike) {
    setEditingSource(null);
    void (async () => {
      await loadSources();
      await loadFeed('replace');
      if (refresh?.error) notify(`Saved #${source.name}, but the refresh failed: ${refresh.error}`, 'error');
      else if (refresh?.added) notify(`Saved #${source.name} · ${refresh.added} new item${refresh.added === 1 ? '' : 's'}`, 'success');
      else notify(`Saved #${source.name}.`, 'success');
    })();
  }

  function handleDeleted(source: SourceDTO) {
    setEditingSource(null);
    const wasActive = activeSourceId === source.id;
    void (async () => {
      await loadSources();
      if (wasActive) {
        activeItemRef.current = null;
        feedKeyRef.current += 1;
        scrollAnchorRef.current = null;
        loadingMoreRef.current = false;
        setLoadingMore(false);
        setActiveItemId(null);
        setFeedLoading(true);
        applyFeed(EMPTY_FEED);
        setActiveSourceId(null);
        setFilter('all');
      } else {
        await loadFeed('replace');
      }
      notify(`Removed #${source.name} and its stored items.`, 'info');
    })();
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // The session may already be gone; either way return to the sign-in screen.
    }
    onSignedOut();
  }

  const activeItem = activeItemId == null ? null : feed.items.find((item) => item.id === activeItemId) ?? null;
  const headerTitle = activeSource ? activeSource.name : GLOBAL_TITLES[filter];
  const headerSubtitle = activeSource
    ? activeSource.lastError
      ? `Last fetch failed: ${activeSource.lastError}`
      : activeSource.description || hostOf(activeSource.feedUrl)
    : `${sources.length} source${sources.length === 1 ? '' : 's'} · ${stats.all.toLocaleString()} item${stats.all === 1 ? '' : 's'} stored locally`;
  const HeaderIcon = activeSource ? null : RAIL_ITEMS.find((entry) => entry.id === filter)?.icon ?? Inbox;
  const currentRefreshing = refreshingAll || (activeSourceId != null && refreshingIds.has(activeSourceId));
  const hasSources = sources.length > 0;

  const groupedItems = useMemo(() => {
    let previous = '';
    return feed.items.map((item) => {
      const timestamp = item.publishedAt ?? item.fetchedAt;
      const key = dayKey(timestamp);
      const showDivider = key !== previous;
      previous = key;
      return { item, showDivider, label: showDivider ? dayLabel(timestamp) : '' };
    });
  }, [feed.items]);

  const emptyCopy = (() => {
    if (activeSourceId == null) {
      if (!hasSources) return null;
      if (filter === 'unread') return { title: 'You’re all caught up', text: 'No unread items across your sources.', icon: Check };
      if (filter === 'bookmarked') return { title: 'No bookmarks yet', text: 'Tap the bookmark icon on any item and it will wait for you here.', icon: Bookmark };
      if (filter === 'readLater') return { title: 'Your Read later list is empty', text: 'Save items with the clock icon to build a reading queue.', icon: Clock3 };
      return { title: 'No items stored yet', text: 'Refresh your sources to pull in their latest stories.', icon: Inbox };
    }
    if (filter === 'all') return { title: 'Nothing here yet', text: 'This source hasn’t published anything yet, or its latest fetch came back empty.', icon: Rss };
    if (filter === 'unread') return { title: 'You’re all caught up', text: 'No unread items in this channel.', icon: Check };
    if (filter === 'bookmarked') return { title: 'No bookmarks in this channel', text: 'Bookmark an item and it will show up here.', icon: Bookmark };
    return { title: 'Nothing queued for later', text: 'Save an item for later and it will appear here.', icon: Clock3 };
  })();

  return (
    <div className="workspace">
      <nav className="rail" aria-label="Smart views and account">
        <button type="button" className="rail-brand" onClick={() => selectScope(null, 'all')} title="Malli · All items" aria-label="Malli — All items">
          <BrandMark size={42} />
        </button>
        <div className="rail-sep" />
        {RAIL_ITEMS.map((entry) => {
          const Icon = entry.icon;
          const active = activeSourceId === null && filter === entry.id;
          const badgeCount = entry.id === 'unread' ? stats.unread : 0;
          return (
            <button
              key={entry.id}
              type="button"
              className={`rail-btn ${active ? 'is-active' : ''}`}
              onClick={() => selectScope(null, entry.id)}
              title={entry.label}
              aria-label={entry.label}
              aria-current={active ? 'page' : undefined}
            >
              <Icon size={20} />
              {badgeCount > 0 && <span className="rail-badge">{badgeCount > 99 ? '99+' : badgeCount}</span>}
              <span className="rail-tooltip">{entry.label}</span>
            </button>
          );
        })}
        <div className="rail-spacer" />
        <button
          type="button"
          className="rail-btn"
          onClick={onToggleTheme}
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
          <span className="rail-tooltip">{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
        </button>
        <button type="button" className="rail-btn" onClick={handleLogout} title="Sign out" aria-label="Sign out">
          <LogOut size={19} />
          <span className="rail-tooltip">Sign out</span>
        </button>
        <div className="rail-avatar" title="Local workspace" aria-hidden="true">
          M
        </div>
      </nav>

      {sidebarOpen && <button type="button" className="sidebar-scrim" aria-label="Close channels" onClick={() => setSidebarOpen(false)} />}

      <aside className={`sidebar ${sidebarOpen ? 'is-open' : ''}`} aria-label="Sources">
        <div className="server-head">
          <div className="server-head-text">
            <strong>Malli RSS</strong>
            <span>Feeds as channels</span>
          </div>
          <span className="server-badge">Local</span>
        </div>
        <div className="sidebar-scroll">
          <div className="section-label">
            <span>Feeds</span>
            <span className="section-count">{sources.length}</span>
            <button type="button" className="section-add" onClick={() => setShowAdd(true)} title="Add a source" aria-label="Add a source">
              <Plus size={15} />
            </button>
          </div>
          {!sourcesLoaded ? (
            <div className="sidebar-skeleton" aria-hidden="true">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="sidebar-skeleton-row">
                  <span className="sk sk-dot" />
                  <span className="sk sk-line" style={{ width: `${48 + ((i * 13) % 34)}%` }} />
                </div>
              ))}
            </div>
          ) : sources.length === 0 ? (
            <div className="sidebar-empty">
              <div className="sidebar-empty-icon">
                <Rss size={18} />
              </div>
              <strong>No channels yet</strong>
              <p>Add a feed or any website you want to follow.</p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowAdd(true)}>
                <Plus size={14} /> Add source
              </button>
            </div>
          ) : (
            <ul className="channel-list">
              {sources.map((source) => {
                const active = activeSourceId === source.id;
                const isRefreshing = refreshingIds.has(source.id);
                return (
                  <li key={source.id}>
                    <div className={`channel-row ${active ? 'is-active' : ''} ${!source.active ? 'is-paused' : ''}`}>
                      <button
                        type="button"
                        className="channel-btn"
                        onClick={() => selectScope(source.id)}
                        aria-current={active ? 'page' : undefined}
                        title={source.lastError ? `${source.name} — last fetch failed: ${source.lastError}` : `${source.name} · ${intervalLabel(source.refreshMinutes)}`}
                      >
                        <span className="channel-hash" aria-hidden="true">
                          #
                        </span>
                        <span className="channel-name">{source.name}</span>
                        {isRefreshing ? (
                          <LoaderCircle size={13} className="spin channel-state-icon" />
                        ) : source.lastError ? (
                          <AlertTriangle size={13} className="channel-error-icon" />
                        ) : !source.active ? (
                          <span className="paused-tag">paused</span>
                        ) : null}
                        {source.unreadCount > 0 && <span className="channel-unread">{source.unreadCount > 999 ? '999+' : source.unreadCount}</span>}
                      </button>
                      <button
                        type="button"
                        className="channel-edit"
                        onClick={() => setEditingSource(source)}
                        title={`Edit ${source.name}`}
                        aria-label={`Edit ${source.name}`}
                      >
                        <Settings2 size={14} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="sidebar-foot">
          <div className="storage-row">
            <Database size={16} aria-hidden="true" />
            <div>
              <strong>Stored locally</strong>
              <span>{stats.all.toLocaleString()} item{stats.all === 1 ? '' : 's'} · SQLite · no quota</span>
            </div>
          </div>
          <div className="sidebar-foot-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={refreshAll} disabled={refreshingAll || !hasSources}>
              <RotateCw size={14} className={refreshingAll ? 'spin' : ''} /> {refreshingAll ? 'Refreshing…' : 'Refresh all'}
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowAdd(true)}>
              <Plus size={15} /> Add source
            </button>
          </div>
        </div>
      </aside>

      <main className="chat-pane">
        <header className="channel-header">
          <div className="channel-head-row">
            <button type="button" className="icon-btn mobile-menu-btn" onClick={() => setSidebarOpen(true)} aria-label="Open channels">
              <Menu size={19} />
            </button>
            <div className="channel-title-wrap">
              <div className="channel-title-row">
                <span className="channel-title-icon" aria-hidden="true">
                  {activeSource ? '#' : HeaderIcon ? <HeaderIcon size={19} /> : null}
                </span>
                <h1>{headerTitle}</h1>
                {activeSource?.kind === 'web' && (
                  <span className="mini-badge">
                    <Radio size={11} /> Web source
                  </span>
                )}
                {activeSource && !activeSource.active && <span className="mini-badge mini-badge-muted">Paused</span>}
              </div>
              <div className={`channel-sub ${activeSource?.lastError ? 'is-error' : ''}`} title={headerSubtitle}>
                {activeSource?.lastError && <AlertTriangle size={12} aria-hidden="true" />}
                <span>{headerSubtitle}</span>
              </div>
            </div>
            <div className="channel-tools">
              <button
                type="button"
                className="btn btn-ghost btn-sm mark-all-btn"
                onClick={markAllRead}
                disabled={feedLoading || feed.counts.unread === 0}
                title="Mark every unread item in this channel as read"
              >
                <CheckCheck size={15} /> Mark all read
              </button>
              <button
                type="button"
                className="icon-btn refresh-btn"
                onClick={refreshCurrent}
                disabled={currentRefreshing || !hasSources}
                title={activeSource ? `Check ${activeSource.name} for new items` : 'Check all sources for new items'}
                aria-label={activeSource ? 'Refresh this source' : 'Refresh all sources'}
              >
                <RotateCw size={17} className={currentRefreshing ? 'spin' : ''} />
              </button>
            </div>
          </div>
          <div className="filter-row" role="tablist" aria-label="Filter items">
            {FILTERS.map((entry) => (
              <button
                key={entry}
                type="button"
                role="tab"
                aria-selected={filter === entry}
                className={`filter-tab ${filter === entry ? 'is-active' : ''}`}
                onClick={() => selectScope(activeSourceId, entry)}
              >
                <span>{FILTER_LABELS[entry]}</span>
                <span className="filter-count">{feed.counts[entry]}</span>
              </button>
            ))}
          </div>
        </header>

        <div className="feed-scroll" ref={scrollRef} onScroll={handleFeedScroll}>
          {feedLoading ? (
            <FeedSkeleton />
          ) : !hasSources && sourcesLoaded ? (
            <div className="welcome">
              <div className="welcome-mark">
                <BrandMark size={62} />
              </div>
              <span className="eyebrow">Your reading room is empty</span>
              <h2>Build your own feed channels</h2>
              <p>
                Add an RSS or Atom feed, a JSON Feed, or just a website you wish had one. Malli pulls it in, keeps it on
                your disk, and lays it out like a conversation.
              </p>
              <button type="button" className="btn btn-primary btn-lg" onClick={() => setShowAdd(true)}>
                <Plus size={18} /> Add your first source
              </button>
              <div className="welcome-features">
                <div className="welcome-feature">
                  <span className="wf-icon wf-icon-rss">
                    <Rss size={18} />
                  </span>
                  <strong>Feeds, found for you</strong>
                  <span>Paste any site. Malli discovers RSS, Atom, RDF or JSON feeds automatically.</span>
                </div>
                <div className="welcome-feature">
                  <span className="wf-icon wf-icon-web">
                    <Radio size={18} />
                  </span>
                  <strong>No feed? No problem</strong>
                  <span>Malli can watch a normal web page for new articles and fetch the full story.</span>
                </div>
                <div className="welcome-feature">
                  <span className="wf-icon wf-icon-store">
                    <Database size={18} />
                  </span>
                  <strong>Yours, with no quota</strong>
                  <span>Everything is stored in a local SQLite file that grows with your disk, not a plan.</span>
                </div>
              </div>
            </div>
          ) : feed.items.length === 0 ? (
            <div className="empty-feed">
              {emptyCopy && (
                <>
                  <span className="empty-feed-icon">
                    <emptyCopy.icon size={24} />
                  </span>
                  <h2>{emptyCopy.title}</h2>
                  <p>{emptyCopy.text}</p>
                </>
              )}
              {activeSource?.lastError && (
                <div className="notice notice-error empty-feed-notice">
                  <AlertTriangle size={15} />
                  <span>{activeSource.lastError}</span>
                </div>
              )}
              <div className="empty-feed-actions">
                {filter !== 'all' && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => selectScope(activeSourceId, 'all')}>
                    View all items
                  </button>
                )}
                {hasSources && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={refreshCurrent} disabled={currentRefreshing}>
                    <RotateCw size={14} className={currentRefreshing ? 'spin' : ''} />
                    {currentRefreshing ? 'Refreshing…' : activeSource ? 'Check this source' : 'Refresh all sources'}
                  </button>
                )}
                {activeSource && filter === 'all' && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingSource(activeSource)}>
                    <Settings2 size={14} /> Edit source
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="feed-list">
                <div className="feed-start">
                  {feed.nextCursor ? (
                    <button
                      type="button"
                      className="feed-older-btn"
                      onClick={() => void loadFeed('append')}
                      disabled={loadingMore}
                      title="Older stories load automatically when you scroll up"
                    >
                      {loadingMore ? <LoaderCircle size={14} className="spin" /> : <ArrowUp size={14} />}
                      {loadingMore ? 'Loading older stories…' : 'Scroll up for older stories'}
                    </button>
                  ) : (
                    <span className="feed-start-label">
                      <Check size={14} /> Beginning of this channel
                    </span>
                  )}
                </div>
                {groupedItems.map(({ item, showDivider, label }) => (
                  <Fragment key={item.id}>
                    {showDivider && (
                      <div className="day-divider" role="separator">
                        <span>{label}</span>
                      </div>
                    )}
                    <FeedMessage item={item} active={activeItemId === item.id} onOpen={openItem} onPatch={handlePatch} />
                  </Fragment>
                ))}
              </div>
              <div className="feed-end">
                <span className="feed-caught-up">
                  <Check size={14} /> You’re up to date · {feed.items.length} item{feed.items.length === 1 ? '' : 's'} loaded
                </span>
              </div>
            </>
          )}
        </div>
      </main>

      {activeItemId != null && <button type="button" className="drawer-scrim" aria-label="Close article preview" onClick={closeDrawer} />}
      {activeItemId != null && (
        <ArticleDrawer key={activeItemId} itemId={activeItemId} initialItem={activeItem} onClose={closeDrawer} onPatch={handlePatch} />
      )}

      {showAdd && <AddSourceModal onClose={() => setShowAdd(false)} onCreated={handleCreated} />}
      {editingSource && (
        <EditSourceModal source={editingSource} onClose={() => setEditingSource(null)} onSaved={handleSaved} onDeleted={handleDeleted} />
      )}

      <div className="toast-stack" aria-live="polite" role="status">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.kind}`}>
            <span className="toast-icon">
              {toast.kind === 'success' ? <Check size={15} /> : toast.kind === 'error' ? <AlertTriangle size={15} /> : <Info size={15} />}
            </span>
            <span className="toast-text">{toast.text}</span>
            <button
              type="button"
              className="toast-close"
              onClick={() => setToasts((prev) => prev.filter((entry) => entry.id !== toast.id))}
              aria-label="Dismiss notification"
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
