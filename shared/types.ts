export type SourceKind = 'rss' | 'web';

export type Filter = 'all' | 'unread' | 'bookmarked' | 'readLater';

export interface SelectorConfig {
  item?: string;
  title?: string;
  link?: string;
  summary?: string;
  date?: string;
  image?: string;
}

export interface SourceDTO {
  id: number;
  name: string;
  kind: SourceKind;
  inputUrl: string;
  feedUrl: string;
  siteUrl: string | null;
  iconUrl: string | null;
  description: string | null;
  color: string;
  refreshMinutes: number;
  selectors: SelectorConfig | null;
  lastFetchedAt: string | null;
  lastError: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  unreadCount: number;
  itemCount: number;
}

export interface ItemDTO {
  id: number;
  sourceId: number;
  sourceName: string;
  sourceColor: string;
  sourceIconUrl: string | null;
  guid: string;
  url: string | null;
  title: string;
  author: string | null;
  excerpt: string | null;
  imageUrl: string | null;
  publishedAt: string | null;
  fetchedAt: string;
  readAt: string | null;
  bookmarkedAt: string | null;
  readLaterAt: string | null;
  extractionState: 'none' | 'ok' | 'failed';
}

export interface Counts {
  all: number;
  unread: number;
  read: number;
  bookmarked: number;
  readLater: number;
}

export interface Stats extends Counts {
  sources: number;
}

export interface SourcesResponse {
  sources: SourceDTO[];
  stats: Stats;
}

export interface ItemsResponse {
  items: ItemDTO[];
  nextCursor: string | null;
  counts: Counts;
}

export interface ArticleResponse {
  item: ItemDTO;
  contentHtml: string | null;
  contentSource: 'extracted' | 'feed' | 'none';
  extractionState: 'none' | 'ok' | 'failed';
  extractionError: string | null;
  readingMinutes: number | null;
}

export interface PreviewItem {
  title: string;
  url: string;
  publishedAt: string | null;
  excerpt: string | null;
  imageUrl: string | null;
}

export interface DiscoverResult {
  kind: SourceKind;
  format: string | null;
  inputUrl: string;
  feedUrl: string;
  siteUrl: string;
  name: string;
  description: string | null;
  iconUrl: string | null;
  items: PreviewItem[];
  selectors: SelectorConfig | null;
  warning: string | null;
}

export interface AuthStatus {
  setupRequired: boolean;
  authenticated: boolean;
}

export interface CreateSourceInput {
  kind: SourceKind;
  inputUrl: string;
  feedUrl: string;
  siteUrl?: string | null;
  name: string;
  description?: string | null;
  iconUrl?: string | null;
  color?: string;
  refreshMinutes?: number;
  selectors?: SelectorConfig | null;
}
