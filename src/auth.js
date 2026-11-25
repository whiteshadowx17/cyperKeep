'use strict';

const crypto = require('node:crypto');

/**
 * Optional HTTP Basic authentication.
 *
 * Keep.Cyper is designed to be open to the local network, which is fine on a
 * LAN but not on a public VPS. Setting KEEPNET_PASSWORD turns on a single
 * shared password for the whole app.
 *
 *   KEEPNET_PASSWORD=hunter2        enable with user "keepnet"
 *   KEEPNET_USER=admin KEEPNET_PASSWORD=hunter2
 *
 * When enabled, every route requires the credentials. The browser's native
 * basic-auth dialog handles the login, so no custom UI is required and the
 * EventSource stream keeps working.
 */

const REALM = 'Keep.Cyper';

function parseBasic(header) {
  if (typeof header !== 'string') return null;
  if (!/^basic\s+/i.test(header)) return null;

  let decoded;
  try {
    decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8');
  } catch {
    return null;
  }

  const sep = decoded.indexOf(':');
  if (sep === -1) return null;

  return {
    user: decoded.slice(0, sep),
    pass: decoded.slice(sep + 1),
  };
}

/**
 * Compare two strings without leaking their contents through timing.
 * Both sides are hashed first so the comparison is over equal-length
 * buffers regardless of input length.
 */
function safeEqual(a, b) {
  const hash = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
}

/**
 * Build the auth middleware.
 * Returns a pass-through middleware when no password is configured.
 */
function createAuthMiddleware() {
  const password = process.env.KEEPNET_PASSWORD;
  const user = process.env.KEEPNET_USER || 'keepnet';

  if (!password) {
    return {
      enabled: false,
      middleware: (req, res, next) => next(),
      describe: () => 'disabled (no KEEPNET_PASSWORD set)',
    };
  }

  // Simple per-IP throttle so a wrong password cannot be brute-forced
  // quickly. Cheap and in-memory, which is all a single-process app needs.
  const attempts = new Map();
  const WINDOW_MS = 10 * 60 * 1000;
  const MAX_ATTEMPTS = 10;
  const BLOCK_MS = 5 * 60 * 1000;

  function clientKey(req) {
    return req.ip || req.socket.remoteAddress || 'unknown';
  }

  function isBlocked(key) {
    const entry = attempts.get(key);
    if (!entry) return false;
    if (Date.now() - entry.first > WINDOW_MS) {
      attempts.delete(key);
      return false;
    }
    if (entry.blockedUntil && Date.now() < entry.blockedUntil) {
      return true;
    }
    return false;
  }

  function recordFailure(key) {
    const now = Date.now();
    let entry = attempts.get(key);
    if (!entry || now - entry.first > WINDOW_MS) {
      entry = { count: 0, first: now, blockedUntil: 0 };
    }
    entry.count += 1;
    if (entry.count >= MAX_ATTEMPTS) {
      entry.blockedUntil = now + BLOCK_MS;
      entry.count = 0;
      entry.first = now;
    }
    attempts.set(key, entry);
  }

  // Stop the map growing forever.
  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of attempts) {
      if (now - entry.first > WINDOW_MS && (!entry.blockedUntil || now > entry.blockedUntil)) {
        attempts.delete(key);
      }
    }
  }, WINDOW_MS);
  sweeper.unref();

  const middleware = (req, res, next) => {
    const key = clientKey(req);

    // A locked-out client is blocked outright, even if it somehow knows the
    // correct password. Otherwise the lockout would not slow an attacker
    // down at the moment it matters.
    if (isBlocked(key)) {
      res.setHeader('Retry-After', String(Math.ceil(BLOCK_MS / 1000)));
      return res.status(429).send('Too many failed sign-in attempts. Try again later.');
    }

    const creds = parseBasic(req.headers.authorization);

    if (creds && safeEqual(creds.user, user) && safeEqual(creds.pass, password)) {
      // A successful sign-in clears the counter.
      attempts.delete(key);
      return next();
    }

    if (creds) recordFailure(key);

    res.setHeader('WWW-Authenticate', `Basic realm="${REALM}", charset="UTF-8"`);
    res.status(401).send(
      '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>Keep.Cyper - Sign in</title>' +
        '<style>body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;' +
        'background:#04070f;color:#d8f5ff;display:grid;place-items:center;height:100vh;margin:0}' +
        'div{text-align:center;padding:24px}' +
        'h1{font-size:20px;font-weight:500;letter-spacing:.5px;margin:0 0 8px}' +
        'p{color:#7fd4e8;font-size:14px;margin:0}</style></head><body><div>' +
        '<h1>Keep.Cyper</h1><p>Sign in to continue.</p></div></body></html>'
    );
  };

  return {
    enabled: true,
    middleware,
    describe: () => `enabled (user "${user}")`,
  };
}

module.exports = { createAuthMiddleware };
