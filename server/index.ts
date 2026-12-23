import { existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app';
import { openDb } from './db';
import { EventBus } from './events';
import { RefreshService } from './services/refresh';

const root = process.cwd();
const dbPath = process.env.MALLI_DB ? resolve(process.env.MALLI_DB) : join(root, 'data', 'malli.db');
const clientDir = resolve(root, 'dist', 'client');
const port = Number(process.env.PORT ?? 8787);
const hostname = process.env.HOST ?? '127.0.0.1';

const db = openDb(dbPath);
const bus = new EventBus();
const refresh = new RefreshService(db, bus);
const app = createApp({ db, refresh, bus });

app.all('/api/*', (c) => c.json({ error: 'API route not found.' }, 404));

const indexFile = join(clientDir, 'index.html');
if (existsSync(indexFile)) {
  const rootRel = relative(root, clientDir) || '.';
  app.use('*', serveStatic({ root: rootRel }));
  app.get('*', serveStatic({ path: relative(root, indexFile) }));
} else {
  app.get('/', (c) =>
    c.text('Malli API is running. Start the UI with "npm run dev" or build it with "npm run build".'),
  );
}

const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`\n  Malli RSS is running at http://${hostname === '0.0.0.0' ? 'localhost' : hostname}:${info.port}`);
  if (hostname !== '127.0.0.1' && hostname !== 'localhost') {
    console.log(`  Network access is enabled (bound to ${hostname}). Use HTTPS (Tailscale or a TLS proxy) before signing in over untrusted networks.`);
  }
  console.log(`  Database: ${dbPath}\n`);
});

refresh.start();

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  refresh.stop();
  server.close(() => {
    try {
      db.close();
    } catch {
      // already closed
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
