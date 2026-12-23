import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bookmark,
  Check,
  Circle,
  Clock3,
  ExternalLink,
  Globe,
  LoaderCircle,
  RotateCw,
  X,
} from 'lucide-react';
import type { ArticleResponse, ItemDTO } from '../../shared/types';
import { api, ApiError } from '../api';
import { formatFullDate, hostOf } from '../utils';
import { SourceIcon } from './SourceIcon';

interface Props {
  itemId: number;
  initialItem: ItemDTO | null;
  onClose: () => void;
  onPatch: (id: number, patch: { read?: boolean; bookmarked?: boolean; readLater?: boolean }) => Promise<ItemDTO | null>;
}

export function ArticleDrawer({ itemId, initialItem, onClose, onPatch }: Props) {
  const [article, setArticle] = useState<ArticleResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState({ nonce: 0, retry: false });
  const [busy, setBusy] = useState<'read' | 'bookmark' | 'later' | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .article(itemId, { signal: controller.signal, retry: reload.retry })
      .then((res) => {
        if (!cancelled) setArticle(res);
      })
      .catch((err) => {
        if (cancelled || (err as Error)?.name === 'AbortError') return;
        setError(err instanceof ApiError ? err.message : 'Could not load the article preview.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [itemId, reload]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const item = article?.item ?? initialItem;
  if (!item) return null;
  const read = Boolean(item.readAt);
  const bookmarked = Boolean(item.bookmarkedAt);
  const readLater = Boolean(item.readLaterAt);
  const timestamp = item.publishedAt ?? item.fetchedAt;

  async function toggle(action: 'read' | 'bookmark' | 'later', patch: { read?: boolean; bookmarked?: boolean; readLater?: boolean }) {
    if (busy) return;
    setBusy(action);
    try {
      const updated = await onPatch(itemId, patch);
      if (updated) setArticle((prev) => (prev ? { ...prev, item: updated } : prev));
    } finally {
      setBusy(null);
    }
  }

  return (
    <aside className="article-drawer" aria-label="Article preview">
      <div className="drawer-top">
        <div className="drawer-source">
          <SourceIcon name={item.sourceName} iconUrl={item.sourceIconUrl} color={item.sourceColor} size={24} />
          <span className="drawer-source-name">{item.sourceName}</span>
        </div>
        <div className="drawer-actions" role="group" aria-label="Article actions">
          <button
            type="button"
            className={`icon-btn ${read ? 'is-on' : ''}`}
            onClick={() => toggle('read', { read: !read })}
            disabled={busy === 'read'}
            title={read ? 'Mark as unread' : 'Mark as read'}
            aria-label={read ? 'Mark as unread' : 'Mark as read'}
            aria-pressed={read}
          >
            {read ? <Check size={17} /> : <Circle size={17} />}
          </button>
          <button
            type="button"
            className={`icon-btn ${bookmarked ? 'is-bookmarked' : ''}`}
            onClick={() => toggle('bookmark', { bookmarked: !bookmarked })}
            disabled={busy === 'bookmark'}
            title={bookmarked ? 'Remove bookmark' : 'Bookmark'}
            aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark'}
            aria-pressed={bookmarked}
          >
            <Bookmark size={17} fill={bookmarked ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            className={`icon-btn ${readLater ? 'is-later' : ''}`}
            onClick={() => toggle('later', { readLater: !readLater })}
            disabled={busy === 'later'}
            title={readLater ? 'Remove from Read later' : 'Read later'}
            aria-label={readLater ? 'Remove from Read later' : 'Read later'}
            aria-pressed={readLater}
          >
            <Clock3 size={17} />
          </button>
          {item.url && (
            <a
              className="icon-btn"
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              title="Open original in a new tab"
              aria-label="Open original in a new tab"
            >
              <ExternalLink size={17} />
            </a>
          )}
          <span className="drawer-divider" aria-hidden="true" />
          <button type="button" className="icon-btn" onClick={onClose} title="Close preview (Esc)" aria-label="Close preview">
            <X size={18} />
          </button>
        </div>
      </div>

      <div className="drawer-scroll">
        {item.imageUrl && (
          <div className="article-hero">
            <img
              src={item.imageUrl}
              alt=""
              referrerPolicy="no-referrer"
              onError={(event) => {
                const parent = event.currentTarget.parentElement;
                if (parent) parent.style.display = 'none';
              }}
            />
          </div>
        )}
        <div className="article-head">
          <div className="article-kicker">
            <span>Article preview</span>
            {hostOf(item.url) && (
              <>
                <span aria-hidden="true">·</span>
                <span>{hostOf(item.url)}</span>
              </>
            )}
          </div>
          <h1 className="article-title">{item.title}</h1>
          <div className="article-meta">
            {item.author && <span className="article-author">{item.author}</span>}
            <time dateTime={timestamp}>{formatFullDate(timestamp)}</time>
            {!loading && article?.readingMinutes && <span>{article.readingMinutes} min read</span>}
          </div>
        </div>

        {loading && (
          <div className="article-skeleton" role="status" aria-live="polite">
            <div className="skeleton-banner">
              <LoaderCircle size={17} className="spin" />
              <div>
                <strong>Fetching the full article…</strong>
                <span>Malli is pulling the readable text from the original page. Slow sites can take a few seconds.</span>
              </div>
            </div>
            <div className="skeleton-line w-95" />
            <div className="skeleton-line w-88" />
            <div className="skeleton-line w-72" />
            <div className="skeleton-block" />
            <div className="skeleton-line w-90" />
            <div className="skeleton-line w-84" />
            <div className="skeleton-line w-60" />
          </div>
        )}

        {!loading && error && (
          <div className="drawer-error" role="alert">
            <AlertTriangle size={24} />
            <h2>We couldn&apos;t load the preview</h2>
            <p>{error}</p>
            <div className="drawer-error-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReload((r) => ({ nonce: r.nonce + 1, retry: true }))}>
                <RotateCw size={14} /> Try again
              </button>
              {item.url && (
                <a className="btn btn-ghost btn-sm" href={item.url} target="_blank" rel="noopener noreferrer">
                  Open original <ArrowUpRight size={14} />
                </a>
              )}
            </div>
          </div>
        )}

        {!loading && !error && article && (
          <>
            {article.extractionState === 'failed' && (
              <div className="notice notice-warn drawer-notice">
                <AlertTriangle size={16} />
                <div>
                  <strong>Full article couldn&apos;t be extracted</strong>
                  <span>
                    {article.contentHtml
                      ? 'Showing what the feed or page listing provided instead.'
                      : 'This page didn’t give us readable article text. You can still open the original below.'}
                  </span>
                  {article.extractionError && <small>{article.extractionError}</small>}
                </div>
              </div>
            )}
            {article.contentHtml ? (
              <>
                <div className="article-content" dangerouslySetInnerHTML={{ __html: article.contentHtml }} />
                {article.contentSource === 'feed' && article.extractionState !== 'failed' && (
                  <p className="article-footnote">
                    This preview comes from the feed because a full-text version wasn&apos;t available yet.
                  </p>
                )}
              </>
            ) : (
              <div className="drawer-empty">
                <span className="drawer-empty-icon">
                  <Globe size={22} />
                </span>
                <h2>No preview text available</h2>
                <p>This item only contained a headline. Open the original page to read the full story.</p>
                {item.url && (
                  <a className="btn btn-primary btn-sm" href={item.url} target="_blank" rel="noopener noreferrer">
                    Open original <ArrowUpRight size={14} />
                  </a>
                )}
              </div>
            )}
          </>
        )}

        {!loading && !error && item.url && (
          <div className="drawer-footer">
            <a className="btn btn-secondary drawer-open-full" href={item.url} target="_blank" rel="noopener noreferrer">
              Read on {hostOf(item.url) || 'original site'} <ArrowUpRight size={15} />
            </a>
            <span className="drawer-cache-note">Preview cached locally after first load</span>
          </div>
        )}
      </div>
    </aside>
  );
}
