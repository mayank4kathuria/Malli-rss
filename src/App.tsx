import { useCallback, useEffect, useState } from 'react';
import { LoaderCircle, RotateCw } from 'lucide-react';
import type { AuthStatus } from '../shared/types';
import { api, ApiError, setUnauthorizedHandler } from './api';
import { AuthScreen } from './components/AuthScreen';
import { BrandMark } from './components/BrandMark';
import { Workspace } from './Workspace';

type Theme = 'dark' | 'light';

function initialTheme(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('malli.theme', theme);
    } catch {
      // Private mode or disabled storage: the theme just won't persist.
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute('content', theme === 'dark' ? '#17181c' : '#f1f2f6');
  }, [theme]);

  const boot = useCallback(async () => {
    setBootError(null);
    try {
      setAuth(await api.authStatus());
    } catch (error) {
      setBootError(error instanceof ApiError ? error.message : 'Could not reach the server.');
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setAuth({ setupRequired: false, authenticated: false }));
    void boot();
    return () => setUnauthorizedHandler(null);
  }, [boot]);

  if (bootError) {
    return (
      <div className="boot-screen">
        <BrandMark size={54} />
        <h1>Malli can’t reach its server</h1>
        <p>{bootError}</p>
        <button type="button" className="btn btn-primary" onClick={() => void boot()}>
          <RotateCw size={16} /> Try again
        </button>
      </div>
    );
  }

  if (!auth) {
    return (
      <div className="boot-screen" role="status" aria-live="polite">
        <BrandMark size={54} />
        <div className="boot-loading">
          <LoaderCircle size={17} className="spin" /> Opening your reading room…
        </div>
      </div>
    );
  }

  if (!auth.authenticated) {
    return <AuthScreen mode={auth.setupRequired ? 'setup' : 'login'} onDone={setAuth} />;
  }

  return (
    <Workspace
      theme={theme}
      onToggleTheme={() => setTheme((value) => (value === 'dark' ? 'light' : 'dark'))}
      onSignedOut={() => setAuth({ setupRequired: false, authenticated: false })}
    />
  );
}
