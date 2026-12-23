import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Bookmark, Clock3, Eye, EyeOff, LoaderCircle, LockKeyhole, Radio, ShieldCheck } from 'lucide-react';
import type { AuthStatus } from '../../shared/types';
import { api, ApiError } from '../api';
import { BrandMark } from './BrandMark';

interface Props {
  mode: 'setup' | 'login';
  onDone: (status: AuthStatus) => void;
}

export function AuthScreen({ mode, onDone }: Props) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const setup = mode === 'setup';

  useEffect(() => {
    setError(null);
    setPassword('');
    setConfirm('');
    inputRef.current?.focus();
  }, [mode]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (setup) {
      if (password.length < 8) {
        setError('Use at least 8 characters for your password.');
        return;
      }
      if (password !== confirm) {
        setError('Those passwords do not match.');
        return;
      }
    } else if (!password) {
      setError('Enter your password to continue.');
      return;
    }
    setBusy(true);
    try {
      const status = setup ? await api.setup(password) : await api.login(password);
      onDone(status);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-glow auth-glow-a" />
      <div className="auth-glow auth-glow-b" />
      <main className="auth-layout">
        <section className="auth-hero" aria-label="About Malli">
          <div className="auth-brand">
            <BrandMark size={38} />
            <span className="brand-word">Malli</span>
          </div>
          <p className="auth-kicker">A calmer place for your feeds</p>
          <h1>
            Your feeds,
            <br />
            <span>as channels.</span>
          </h1>
          <p className="auth-lede">
            RSS, newsletters and stubborn sites without a feed — gathered into one quiet, local-first reading room.
          </p>
          <div className="auth-demo" aria-hidden="true">
            <div className="auth-demo-row">
              <span className="auth-demo-hash">#</span>
              <span className="auth-demo-name">design-weekly</span>
              <span className="auth-demo-pill">3</span>
            </div>
            <div className="auth-demo-message">
              <span className="auth-demo-avatar" style={{ background: '#ff7a66' }}>
                DW
              </span>
              <div>
                <div className="auth-demo-meta">
                  <strong>design-weekly</strong>
                  <span>12m ago</span>
                </div>
                <div className="auth-demo-title">The quiet return of the personal website</div>
                <div className="auth-demo-line" />
                <div className="auth-demo-line short" />
              </div>
            </div>
            <div className="auth-demo-features">
              <span>
                <Bookmark size={13} /> Save for later
              </span>
              <span>
                <Clock3 size={13} /> Read at your pace
              </span>
              <span>
                <Radio size={13} /> Works without RSS
              </span>
            </div>
          </div>
        </section>

        <section className="auth-card" aria-labelledby="auth-title">
          <span className="eyebrow">{setup ? 'First-time setup' : 'Welcome back'}</span>
          <h2 id="auth-title">{setup ? 'Create your passphrase' : 'Unlock your reading room'}</h2>
          <p className="auth-card-lede">
            {setup
              ? 'One password protects your feeds on this server and every device you read from.'
              : 'Enter the password you set for this Malli workspace.'}
          </p>
          <form onSubmit={submit} className="auth-form" noValidate>
            <label className="field-label" htmlFor="auth-password">
              Password
            </label>
            <div className="input-with-icon">
              <LockKeyhole size={16} aria-hidden="true" />
              <input
                ref={inputRef}
                id="auth-password"
                className="input"
                type={show ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={setup ? 'At least 8 characters' : 'Your password'}
                autoComplete={setup ? 'new-password' : 'current-password'}
                autoFocus
                disabled={busy}
                aria-invalid={Boolean(error) || undefined}
              />
              <button
                type="button"
                className="icon-plain"
                onClick={() => setShow((v) => !v)}
                aria-label={show ? 'Hide password' : 'Show password'}
                title={show ? 'Hide password' : 'Show password'}
              >
                {show ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            {setup && (
              <>
                <label className="field-label" htmlFor="auth-confirm">
                  Confirm password
                </label>
                <div className="input-with-icon">
                  <LockKeyhole size={16} aria-hidden="true" />
                  <input
                    id="auth-confirm"
                    className="input"
                    type={show ? 'text' : 'password'}
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    placeholder="Repeat your password"
                    autoComplete="new-password"
                    disabled={busy}
                    aria-invalid={Boolean(error) || undefined}
                  />
                </div>
              </>
            )}
            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}
            <button className="btn btn-primary auth-submit" type="submit" disabled={busy}>
              {busy ? <LoaderCircle size={17} className="spin" /> : <ArrowRight size={17} />}
              {busy ? (setup ? 'Setting up…' : 'Signing in…') : setup ? 'Set up Malli' : 'Sign in'}
            </button>
          </form>
          <div className="auth-card-foot">
            <ShieldCheck size={15} aria-hidden="true" />
            <span>Your password is hashed on this server. Feeds stay in your own SQLite file — no account, no cloud.</span>
          </div>
        </section>
      </main>
    </div>
  );
}
