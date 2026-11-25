'use strict';

const express = require('express');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const store = require('./src/db');
const routes = require('./src/routes');
const events = require('./src/events');
const { createAuthMiddleware } = require('./src/auth');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '5mb' }));

// Baseline security headers. The app is designed for a trusted LAN, but
// these keep a stray injected link or a hostile note from doing damage.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

// Optional shared-password protection. Disabled unless KEEPNET_PASSWORD is
// set, so a plain LAN install behaves exactly as before.
const auth = createAuthMiddleware();
if (auth.enabled) {
  app.use(auth.middleware);
}

// API
app.use('/api', routes);

// Uploaded images.
// Served with a fixed content type and nosniff so the browser never
// interprets an upload as anything other than an image.
app.use(
  '/uploads',
  express.static(store.UPLOAD_DIR, {
    maxAge: '7d',
    index: false,
    fallthrough: true,
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox");
    },
  })
);

// Frontend
const PUBLIC_DIR = path.join(__dirname, 'public');

/**
 * Serve index.html with cache-busting version stamps on the asset URLs.
 *
 * The stamp is the newest mtime across the public directory, so a change to
 * any asset produces a new URL and every device picks up the new build on
 * its next page load — no stale CSS or JS left behind in a browser cache.
 */
let assetVersion = '0';
function computeAssetVersion() {
  let newest = 0;
  for (const name of fs.readdirSync(PUBLIC_DIR)) {
    const file = path.join(PUBLIC_DIR, name);
    try {
      const stat = fs.statSync(file);
      if (stat.isFile()) newest = Math.max(newest, stat.mtimeMs);
    } catch {
      /* skip unreadable entries */
    }
  }
  assetVersion = String(Math.floor(newest));
  return assetVersion;
}

computeAssetVersion();
fs.watch(PUBLIC_DIR, { persistent: false }, () => {
  computeAssetVersion();
});

app.use(
  express.static(PUBLIC_DIR, {
    index: false,
    extensions: ['html'],
    etag: true,
    lastModified: true,
    maxAge: 0,
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'no-cache');
    },
  })
);

/** Render the app shell with version-stamped asset URLs. */
function sendShell(res) {
  const html = fs
    .readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8')
    .replace(/\/((?:styles\.css|app\.js))(\?v=[\d.]+)?/g, `/$1?v=${assetVersion}`);
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(html);
}

// SPA fallback — anything that is not an API call gets the app shell.
app.get(/^\/(?!api|uploads).*/, (req, res) => {
  sendShell(res);
});

// Error handler
app.use((err, req, res, next) => {
  console.error('[error]', err.message);
  if (res.headersSent) return next(err);
  const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
  res.status(status).json({ error: err.message || 'Server error' });
});

/* ------------------------------------------------------ network helpers */

/** Every non-internal IPv4 address this machine answers on. */
function localAddresses() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(nets)) {
    for (const addr of addrs || []) {
      if (addr.family !== 'IPv4' && addr.family !== 4) continue;
      if (addr.internal) continue;
      out.push({ interface: name, address: addr.address });
    }
  }
  return out;
}

function banner() {
  const lines = [
    '',
    '  Keep.Cyper - self-hosted notes',
    '  ------------------------',
    `  Local:    http://localhost:${PORT}`,
  ];
  const addrs = localAddresses();
  if (addrs.length === 0) {
    lines.push('  LAN:      no external IPv4 interface detected');
  } else {
    for (const { interface: iface, address } of addrs) {
      lines.push(`  Network:  http://${address}:${PORT}   (${iface})`);
    }
  }
  lines.push('');
  lines.push('  Share the Network URL with any device on the same Wi-Fi/LAN.');
  lines.push(`  Database: ${store.DB_FILE}`);
  lines.push(`  Auth:     ${auth.describe()}`);
  lines.push('');
  console.log(lines.join('\n'));
}

/**
 * `--print-addresses` lists the reachable URLs and exits, so the address can
 * be looked up without starting the server.
 */
if (process.argv.includes('--print-addresses')) {
  const addrs = localAddresses();
  console.log(`\n  Keep.Cyper is configured for port ${PORT}\n`);
  console.log(`  http://localhost:${PORT}`);
  for (const { interface: iface, address } of addrs) {
    console.log(`  http://${address}:${PORT}    (${iface})`);
  }
  if (addrs.length === 0) {
    console.log('\n  No external IPv4 interface detected.');
    console.log('  Connect to Wi-Fi or Ethernet, then run this again.');
  }
  console.log('');
  process.exit(0);
}

const server = app.listen(PORT, HOST, () => {
  banner();
  events.broadcast('server-start', { revision: store.getRevision() });
});
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n  Port ${PORT} is already in use.`);
    console.error(`  Start on another port with:  set PORT=3001 && npm start\n`);
    process.exit(1);
  }
  throw err;
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log('\n  Shutting down...');
    server.close(() => {
      try {
        store.db.close();
      } catch {
        /* already closed */
      }
      process.exit(0);
    });
  });
}
