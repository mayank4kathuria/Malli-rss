import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  Globe,
  LoaderCircle,
  Plus,
  Radio,
  Rss,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type { CreateSourceInput, DiscoverResult, SelectorConfig, SourceDTO } from '../../shared/types';
import { api, ApiError } from '../api';
import { formatShortDate, hostOf, intervalOptionLabel, intervalLabel } from '../utils';
import { Modal } from './Modal';
import { SourceIcon } from './SourceIcon';

export type RefreshPayloadLike =
  | { sourceId: number; name: string; added: number; updated: number; skipped: number; error?: string; notModified?: boolean }
  | undefined;

const INTERVALS = [5, 15, 30, 60, 180, 720, 1440];

function intervalOptions(extra?: number): number[] {
  const values = new Set(INTERVALS);
  if (extra && extra > 0) values.add(extra);
  return [...values].sort((a, b) => a - b);
}

const SELECTOR_FIELDS: Array<{ key: keyof SelectorConfig; label: string; placeholder: string }> = [
  { key: 'item', label: 'Article container', placeholder: 'article, .post-card' },
  { key: 'title', label: 'Title', placeholder: 'h2 a, .post-title' },
  { key: 'link', label: 'Link', placeholder: 'a.post-link' },
  { key: 'summary', label: 'Summary', placeholder: '.excerpt' },
  { key: 'date', label: 'Date', placeholder: 'time' },
  { key: 'image', label: 'Image', placeholder: 'img' },
];

function cleanSelectors(values: SelectorConfig): SelectorConfig | null {
  const out: SelectorConfig = {};
  for (const field of SELECTOR_FIELDS) {
    const value = values[field.key];
    if (typeof value === 'string' && value.trim()) out[field.key] = value.trim();
  }
  return Object.keys(out).length ? out : null;
}

function SelectorEditor({
  values,
  onChange,
  onTest,
  testing,
  testMessage,
  testError,
  initiallyOpen = false,
}: {
  values: SelectorConfig;
  onChange: (next: SelectorConfig) => void;
  onTest: () => void;
  testing: boolean;
  testMessage: string | null;
  testError: string | null;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <div className="selector-panel">
      <button type="button" className="selector-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <SlidersHorizontal size={15} />
        <span>Custom CSS selectors</span>
        <span className="selector-optional">optional</span>
        <ChevronDown size={16} className={open ? 'chev-rot' : ''} />
      </button>
      {open && (
        <div className="selector-body">
          <p className="field-hint">
            Leave blank to let Malli auto-detect article links. Use CSS selectors when a site needs a nudge.
          </p>
          <div className="selector-grid">
            {SELECTOR_FIELDS.map((field) => (
              <label key={field.key} className="field">
                <span className="field-label">{field.label}</span>
                <input
                  className="input input-sm input-mono"
                  value={values[field.key] ?? ''}
                  onChange={(e) => onChange({ ...values, [field.key]: e.target.value })}
                  placeholder={field.placeholder}
                  spellCheck={false}
                  autoComplete="off"
                />
              </label>
            ))}
          </div>
          <div className="selector-test-row">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onTest} disabled={testing}>
              {testing ? <LoaderCircle size={14} className="spin" /> : <Search size={14} />}
              {testing ? 'Testing…' : 'Test selectors'}
            </button>
            {testMessage && (
              <span className="test-message is-ok">
                <Check size={14} /> {testMessage}
              </span>
            )}
            {testError && (
              <span className="test-message is-error">
                <AlertTriangle size={14} /> {testError}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function PreviewList({ preview }: { preview: DiscoverResult }) {
  if (preview.items.length === 0) {
    return (
      <div className="preview-empty">
        <AlertTriangle size={20} />
        <div>
          <strong>No articles detected yet</strong>
          <p>Open the selector editor below to point Malli at the article links, or add the source and refine it later.</p>
        </div>
      </div>
    );
  }
  const shown = preview.items.slice(0, 6);
  return (
    <div className="preview-block">
      <div className="preview-head">
        <span>Latest items detected</span>
        <span className="preview-count">
          {shown.length} of {preview.items.length}
        </span>
      </div>
      <ul className="preview-list">
        {shown.map((item) => (
          <li key={item.url} className="preview-row">
            {item.imageUrl ? (
              <img
                className="preview-thumb"
                src={item.imageUrl}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            ) : (
              <span className="preview-thumb preview-thumb-fallback">
                <Globe size={15} />
              </span>
            )}
            <div className="preview-row-text">
              <div className="preview-row-title">{item.title}</div>
              <div className="preview-row-meta">
                <span>{hostOf(item.url)}</span>
                {item.publishedAt && <span>{formatShortDate(item.publishedAt)}</span>}
              </div>
              {item.excerpt && <p className="preview-row-excerpt">{item.excerpt}</p>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DiscoverySummary({ preview }: { preview: DiscoverResult }) {
  const isFeed = preview.kind === 'rss';
  return (
    <div className="discovery-summary">
      <div className="discovery-main">
        <SourceIcon name={preview.name} iconUrl={preview.iconUrl} color={isFeed ? '#6d7cff' : '#39c6a4'} size={42} />
        <div className="discovery-main-text">
          <div className="kind-row">
            <span className={`kind-badge ${isFeed ? 'kind-rss' : 'kind-web'}`}>
              {isFeed ? <Rss size={12} /> : <Radio size={12} />}
              {isFeed ? `${preview.format?.toUpperCase() ?? 'RSS'} feed` : 'Web source'}
            </span>
            <span className="kind-host">{hostOf(preview.siteUrl)}</span>
          </div>
          <div className="discovery-url">{preview.feedUrl}</div>
        </div>
      </div>
      {isFeed ? (
        <div className="notice notice-success">
          <Rss size={15} />
          <span>Feed found. New items will land here as channels update automatically.</span>
        </div>
      ) : (
        preview.warning && (
          <div className="notice notice-warn">
            <AlertTriangle size={15} />
            <span>{preview.warning}</span>
          </div>
        )
      )}
    </div>
  );
}

interface AddProps {
  onClose: () => void;
  onCreated: (source: SourceDTO, refresh: RefreshPayloadLike) => void;
}

export function AddSourceModal({ onClose, onCreated }: AddProps) {
  const [step, setStep] = useState<'url' | 'preview'>('url');
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<DiscoverResult | null>(null);
  const [name, setName] = useState('');
  const [refreshMinutes, setRefreshMinutes] = useState(15);
  const [selectors, setSelectors] = useState<SelectorConfig>({});
  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function findSource(event?: React.FormEvent) {
    event?.preventDefault();
    if (!url.trim() || busy) {
      if (!url.trim()) setError('Paste a website or feed URL first.');
      return;
    }
    setBusy(true);
    setError(null);
    setPreview(null);
    setSelectors({});
    setTestMessage(null);
    setTestError(null);
    try {
      const result = await api.discover(url.trim());
      setPreview(result);
      setName(result.name);
      setSelectors(result.selectors ?? {});
      setStep('preview');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not scan that address. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function testSelectors() {
    if (!preview || testing) return;
    setTesting(true);
    setTestError(null);
    setTestMessage(null);
    try {
      const cleaned = cleanSelectors(selectors);
      const result = await api.discover(preview.feedUrl, { mode: 'web', selectors: cleaned });
      if (result.items.length === 0) {
        setTestError('No articles matched those selectors.');
      } else {
        setPreview({ ...result, name: preview.name || result.name, selectors: cleaned });
        setTestMessage(`${result.items.length} article${result.items.length === 1 ? '' : 's'} found`);
      }
    } catch (err) {
      setTestError(err instanceof ApiError ? err.message : 'Could not test those selectors.');
    } finally {
      setTesting(false);
    }
  }

  async function createSource() {
    if (!preview || creating) return;
    if (!name.trim()) {
      setError('Give this source a name.');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const input: CreateSourceInput = {
        kind: preview.kind,
        inputUrl: preview.inputUrl,
        feedUrl: preview.feedUrl,
        siteUrl: preview.siteUrl,
        name: name.trim(),
        description: preview.description,
        iconUrl: preview.iconUrl,
        refreshMinutes,
        selectors: preview.kind === 'web' ? cleanSelectors(selectors) : null,
      };
      const res = await api.createSource(input);
      onCreated(res.source, res.refresh);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not add this source.');
      setCreating(false);
    }
  }

  function back() {
    setStep('url');
    setPreview(null);
    setError(null);
    setTestError(null);
    setTestMessage(null);
  }

  const working = busy || creating;

  return (
    <Modal
      title={step === 'url' ? 'Add a source' : 'Check what Malli found'}
      eyebrow={step === 'url' ? 'New channel' : preview?.kind === 'rss' ? 'Feed ready' : 'Web source ready'}
      icon={step === 'url' ? <Plus size={18} /> : preview?.kind === 'web' ? <Radio size={18} /> : <Rss size={18} />}
      onClose={onClose}
      busy={working}
      wide
      footer={
        step === 'url' ? (
          <>
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={working}>
              Cancel
            </button>
            <button type="submit" form="add-source-form" className="btn btn-primary" disabled={busy}>
              {busy ? <LoaderCircle size={16} className="spin" /> : <Search size={16} />}
              {busy ? 'Looking for a feed…' : 'Find source'}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-ghost" onClick={back} disabled={working}>
              <ArrowLeft size={15} /> Back
            </button>
            <div className="foot-spacer" />
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={working}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={createSource} disabled={working || !name.trim()}>
              {creating ? <LoaderCircle size={16} className="spin" /> : <Plus size={16} />}
              {creating ? 'Adding source…' : 'Add source'}
            </button>
          </>
        )
      }
    >
      {step === 'url' ? (
        <form id="add-source-form" className="form-stack" onSubmit={findSource}>
          <p className="modal-lede">
            Paste a website or feed address. Malli looks for an RSS, Atom, RDF or JSON feed first — and if there
            isn&apos;t one, it can watch the page itself.
          </p>
          <label className="field">
            <span className="field-label">Website or feed URL</span>
            <div className="input-with-icon">
              <Globe size={16} aria-hidden="true" />
              <input
                className="input input-lg"
                data-autofocus
                type="text"
                inputMode="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="example.com or example.com/feed.xml"
                autoComplete="url"
                spellCheck={false}
                disabled={busy}
                aria-invalid={Boolean(error) || undefined}
              />
            </div>
          </label>
          {busy && (
            <div className="scan-status" role="status">
              <LoaderCircle size={16} className="spin" />
              <div>
                <strong>Looking for a feed…</strong>
                <span>Checking the page and common feed addresses. This can take a few seconds.</span>
              </div>
            </div>
          )}
          {error && (
            <div className="form-error" role="alert">
              <AlertTriangle size={15} /> {error}
            </div>
          )}
          <div className="tip-row">
            <span className="tip-chip">
              <Rss size={13} /> RSS / Atom / JSON Feed
            </span>
            <span className="tip-chip">
              <Radio size={13} /> Sites without a feed
            </span>
          </div>
        </form>
      ) : (
        preview && (
          <div className="form-stack">
            <DiscoverySummary preview={preview} />
            <div className="preview-form-grid">
              <label className="field">
                <span className="field-label">Source name</span>
                <input
                  className="input"
                  data-autofocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={120}
                  disabled={working}
                />
              </label>
              <label className="field">
                <span className="field-label">Check for new items</span>
                <select
                  className="input select"
                  value={refreshMinutes}
                  onChange={(e) => setRefreshMinutes(Number(e.target.value))}
                  disabled={working}
                >
                  {intervalOptions(refreshMinutes).map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {intervalOptionLabel(minutes)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {preview.kind === 'web' && (
              <SelectorEditor
                key={preview.feedUrl}
                values={selectors}
                onChange={setSelectors}
                onTest={testSelectors}
                testing={testing}
                testMessage={testMessage}
                testError={testError}
                initiallyOpen={preview.items.length < 2}
              />
            )}
            <PreviewList preview={preview} />
            {error && (
              <div className="form-error" role="alert">
                <AlertTriangle size={15} /> {error}
              </div>
            )}
            <p className="modal-note">
              You can rename this channel, change its refresh interval, or edit its selectors at any time.
            </p>
          </div>
        )
      )}
    </Modal>
  );
}

interface EditProps {
  source: SourceDTO;
  onClose: () => void;
  onSaved: (source: SourceDTO, refresh: RefreshPayloadLike) => void;
  onDeleted: (source: SourceDTO) => void;
}

export function EditSourceModal({ source, onClose, onSaved, onDeleted }: EditProps) {
  const [name, setName] = useState(source.name);
  const [url, setUrl] = useState(source.feedUrl);
  const [refreshMinutes, setRefreshMinutes] = useState(source.refreshMinutes);
  const [active, setActive] = useState(source.active);
  const [selectors, setSelectors] = useState<SelectorConfig>(source.selectors ?? {});
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const busy = saving || deleting;
  const isWeb = source.kind === 'web';

  async function testSelectors() {
    if (testing) return;
    setTesting(true);
    setTestError(null);
    setTestMessage(null);
    try {
      const result = await api.discover(url.trim() || source.feedUrl, { mode: 'web', selectors: cleanSelectors(selectors) });
      if (result.items.length === 0) setTestError('No articles matched those selectors.');
      else setTestMessage(`${result.items.length} article${result.items.length === 1 ? '' : 's'} found`);
    } catch (err) {
      setTestError(err instanceof ApiError ? err.message : 'Could not test those selectors.');
    } finally {
      setTesting(false);
    }
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!name.trim()) {
      setError('Source name cannot be empty.');
      return;
    }
    if (!url.trim()) {
      setError(isWeb ? 'Page URL cannot be empty.' : 'Feed URL cannot be empty.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await api.updateSource(source.id, {
        name: name.trim(),
        feedUrl: url.trim(),
        refreshMinutes,
        active,
        ...(isWeb ? { selectors: cleanSelectors(selectors) } : {}),
      });
      if (res.source) onSaved(res.source, res.refresh);
      else onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save changes.');
      setSaving(false);
    }
  }

  async function remove() {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await api.deleteSource(source.id);
      onDeleted(source);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not delete this source.');
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  return (
    <Modal
      title={confirmDelete ? `Delete #${source.name}?` : `Edit #${source.name}`}
      eyebrow={confirmDelete ? 'This cannot be undone' : isWeb ? 'Web source settings' : 'Feed settings'}
      icon={confirmDelete ? <Trash2 size={18} /> : <SlidersHorizontal size={18} />}
      onClose={onClose}
      busy={busy}
      wide={!confirmDelete}
      footer={
        confirmDelete ? (
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(false)} disabled={deleting}>
              Keep source
            </button>
            <div className="foot-spacer" />
            <button type="button" className="btn btn-danger" onClick={remove} disabled={deleting}>
              {deleting ? <LoaderCircle size={16} className="spin" /> : <Trash2 size={16} />}
              {deleting ? 'Deleting…' : 'Delete source & items'}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-danger-ghost" onClick={() => setConfirmDelete(true)} disabled={busy}>
              <Trash2 size={15} /> Delete
            </button>
            <div className="foot-spacer" />
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" form="edit-source-form" className="btn btn-primary" disabled={busy}>
              {saving ? <LoaderCircle size={16} className="spin" /> : <Save size={16} />}
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </>
        )
      }
    >
      {confirmDelete ? (
        <div className="form-stack">
          <p className="modal-lede">
            This removes the channel and all <strong>{source.itemCount.toLocaleString()}</strong> stored item
            {source.itemCount === 1 ? '' : 's'}, including read states, bookmarks and cached articles. This cannot be undone.
          </p>
          {error && (
            <div className="form-error" role="alert">
              <AlertTriangle size={15} /> {error}
            </div>
          )}
        </div>
      ) : (
        <form id="edit-source-form" className="form-stack" onSubmit={save}>
          <div className="edit-source-head">
            <SourceIcon name={source.name} iconUrl={source.iconUrl} color={source.color} size={38} />
            <div>
              <div className="edit-source-name">{source.name}</div>
              <div className="edit-source-meta">
                {isWeb ? 'Web source' : `${source.kind.toUpperCase()} feed`} · Checking {intervalLabel(source.refreshMinutes)} ·{' '}
                {source.itemCount.toLocaleString()} stored item{source.itemCount === 1 ? '' : 's'}
              </div>
            </div>
          </div>
          {source.lastError && (
            <div className="notice notice-error">
              <AlertTriangle size={15} />
              <span>Last fetch problem: {source.lastError}</span>
            </div>
          )}
          <div className="preview-form-grid">
            <label className="field">
              <span className="field-label">Source name</span>
              <input
                className="input"
                data-autofocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                disabled={busy}
              />
            </label>
            <label className="field">
              <span className="field-label">Check for new items</span>
              <select
                className="input select"
                value={refreshMinutes}
                onChange={(e) => setRefreshMinutes(Number(e.target.value))}
                disabled={busy}
              >
                {intervalOptions(refreshMinutes).map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {intervalOptionLabel(minutes)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            <span className="field-label">{isWeb ? 'Page URL to watch' : 'Feed URL'}</span>
            <input
              className="input input-mono"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              spellCheck={false}
              disabled={busy}
            />
            <span className="field-hint">
              {isWeb
                ? 'Malli re-scans this page for new article links on each check.'
                : 'Changing the feed URL reloads the feed and keeps items that share the same URL or ID.'}
            </span>
          </label>
          {isWeb && (
            <SelectorEditor
              values={selectors}
              onChange={setSelectors}
              onTest={testSelectors}
              testing={testing}
              testMessage={testMessage}
              testError={testError}
              initiallyOpen={Boolean(source.selectors)}
            />
          )}
          <button
            type="button"
            className="toggle-row"
            onClick={() => setActive((v) => !v)}
            role="switch"
            aria-checked={active}
            disabled={busy}
          >
            <span className={`switch ${active ? 'is-on' : ''}`} aria-hidden="true">
              <span />
            </span>
            <span className="toggle-text">
              <strong>{active ? 'Automatic checks are on' : 'Source is paused'}</strong>
              <span>
                {active
                  ? `Malli checks this source ${intervalLabel(refreshMinutes)}.`
                  : 'Malli will skip this source until you turn checks back on.'}
              </span>
            </span>
          </button>
          {error && (
            <div className="form-error" role="alert">
              <AlertTriangle size={15} /> {error}
            </div>
          )}
        </form>
      )}
    </Modal>
  );
}
