import { Bookmark, Check, Circle, Clock3 } from 'lucide-react';
import type { ItemDTO } from '../../shared/types';
import { formatFullDate, timeAgo } from '../utils';
import { SourceIcon } from './SourceIcon';

interface Props {
  item: ItemDTO;
  active: boolean;
  onOpen: (item: ItemDTO) => void;
  onPatch: (id: number, patch: { read?: boolean; bookmarked?: boolean; readLater?: boolean }) => void;
}

export function FeedMessage({ item, active, onOpen, onPatch }: Props) {
  const read = Boolean(item.readAt);
  const bookmarked = Boolean(item.bookmarkedAt);
  const readLater = Boolean(item.readLaterAt);
  const timestamp = item.publishedAt ?? item.fetchedAt;

  function stop(event: React.MouseEvent, action: () => void) {
    event.stopPropagation();
    action();
  }

  return (
    <article
      className={`feed-message ${read ? 'is-read' : 'is-unread'} ${active ? 'is-active' : ''}`}
      data-item-id={item.id}
      onClick={() => onOpen(item)}
      aria-label={`${item.title} from ${item.sourceName}`}
    >
      <div className="message-avatar">
        <SourceIcon name={item.sourceName} iconUrl={item.sourceIconUrl} color={item.sourceColor} size={40} />
      </div>
      <div className="message-main">
        <div className="message-meta">
          <span className="message-source">{item.sourceName}</span>
          <span className="message-dot" aria-hidden="true">
            ·
          </span>
          <time dateTime={timestamp} title={formatFullDate(timestamp)}>
            {timeAgo(timestamp)}
          </time>
          {!read && (
            <span className="unread-tag">
              <span className="unread-dot" aria-hidden="true" />
              New
            </span>
          )}
          {bookmarked && (
            <span className="saved-tag" title="Bookmarked">
              Saved
            </span>
          )}
          {readLater && (
            <span className="later-tag" title="Read later">
              Read later
            </span>
          )}
        </div>
        <h3 className="message-title">
          <button
            type="button"
            className="message-title-btn"
            onClick={(event) => {
              event.stopPropagation();
              onOpen(item);
            }}
          >
            {item.title}
          </button>
        </h3>
        {item.excerpt && <p className="message-excerpt">{item.excerpt}</p>}
        {item.imageUrl && (
          <div className="message-media">
            <img
              src={item.imageUrl}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={(event) => {
                const parent = event.currentTarget.parentElement;
                if (parent) parent.style.display = 'none';
              }}
            />
            <span className="media-open-hint">Open preview</span>
          </div>
        )}
      </div>
      <div className="message-actions" role="group" aria-label="Item actions">
        <button
          type="button"
          className={`msg-action ${read ? 'is-checked' : ''}`}
          title={read ? 'Mark as unread' : 'Mark as read'}
          aria-label={read ? 'Mark as unread' : 'Mark as read'}
          aria-pressed={read}
          onClick={(event) => stop(event, () => onPatch(item.id, { read: !read }))}
        >
          {read ? <Check size={16} /> : <Circle size={16} />}
        </button>
        <button
          type="button"
          className={`msg-action ${bookmarked ? 'is-bookmarked' : ''}`}
          title={bookmarked ? 'Remove bookmark' : 'Bookmark'}
          aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark'}
          aria-pressed={bookmarked}
          onClick={(event) => stop(event, () => onPatch(item.id, { bookmarked: !bookmarked }))}
        >
          <Bookmark size={16} fill={bookmarked ? 'currentColor' : 'none'} />
        </button>
        <button
          type="button"
          className={`msg-action ${readLater ? 'is-later' : ''}`}
          title={readLater ? 'Remove from Read later' : 'Read later'}
          aria-label={readLater ? 'Remove from Read later' : 'Read later'}
          aria-pressed={readLater}
          onClick={(event) => stop(event, () => onPatch(item.id, { readLater: !readLater }))}
        >
          <Clock3 size={16} />
        </button>
      </div>
    </article>
  );
}
