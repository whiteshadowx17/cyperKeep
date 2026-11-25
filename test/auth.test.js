'use strict';

/**
 * Authentication tests.
 *
 * Starts a dedicated instance with KEEPNET_PASSWORD set and verifies that
 * unauthenticated requests are rejected, correct credentials are accepted,
 * and the rate limiter engages.
 *
 * Usage: node test/auth.test.js
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

const PORT = 3222;
const BASE = `http://127.0.0.1:${PORT}`;
const USER = 'testuser';
const PASS = 'correct-horse-battery-staple';

let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` -> ${detail}` : ''}`);
  }
}

function authHeader(user = USER, pass = PASS) {
  return 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
}

async function waitForServer(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await fetch(`${BASE}/api/stats`);
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  return false;
}

async function run() {
  console.log('\nKeep.Cyper auth tests\n');

  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      KEEPNET_PASSWORD: PASS,
      KEEPNET_USER: USER,
      KEEPNET_DATA_DIR: path.join(require('node:os').tmpdir(), 'keepnet-authtest'),
    },
    stdio: 'ignore',
  });

  try {
    if (!(await waitForServer())) {
      console.log('  FAIL server did not start');
      process.exit(1);
    }

    // --------------------------------------------------- unauthenticated
    const anon = await fetch(`${BASE}/api/stats`);
    check('unauthenticated API request is rejected', anon.status === 401, `status ${anon.status}`);
    check(
      'challenge header is present',
      (anon.headers.get('www-authenticate') || '').startsWith('Basic'),
      anon.headers.get('www-authenticate')
    );

    const anonPage = await fetch(`${BASE}/`);
    check('unauthenticated page load is rejected', anonPage.status === 401, `status ${anonPage.status}`);

    const anonUpload = await fetch(`${BASE}/uploads/anything.png`);
    check('unauthenticated upload path is rejected', anonUpload.status === 401, `status ${anonUpload.status}`);

    const anonSse = await fetch(`${BASE}/api/events`);
    check('unauthenticated SSE stream is rejected', anonSse.status === 401, `status ${anonSse.status}`);

    // ------------------------------------------------------ authenticated
    const ok = await fetch(`${BASE}/api/stats`, { headers: { Authorization: authHeader() } });
    check('correct credentials are accepted', ok.status === 200, `status ${ok.status}`);

    const okPage = await fetch(`${BASE}/`, { headers: { Authorization: authHeader() } });
    check('authenticated page load works', okPage.status === 200, `status ${okPage.status}`);
    check(
      'authenticated page serves the app shell',
      (await okPage.text()).includes('Keep.Cyper')
    );

    // -------------------------------------------------------- wrong creds
    const wrongPass = await fetch(`${BASE}/api/stats`, {
      headers: { Authorization: authHeader(USER, 'wrong') },
    });
    check('wrong password is rejected', wrongPass.status === 401, `status ${wrongPass.status}`);

    const wrongUser = await fetch(`${BASE}/api/stats`, {
      headers: { Authorization: authHeader('someone-else', PASS) },
    });
    check('wrong username is rejected', wrongUser.status === 401, `status ${wrongUser.status}`);

    const malformed = await fetch(`${BASE}/api/stats`, {
      headers: { Authorization: 'Basic not-base64!!' },
    });
    check('malformed auth header is rejected', malformed.status === 401, `status ${malformed.status}`);

    const bearer = await fetch(`${BASE}/api/stats`, {
      headers: { Authorization: 'Bearer sometoken' },
    });
    check('non-basic auth scheme is rejected', bearer.status === 401, `status ${bearer.status}`);

    // ------------------------------------------------------- write access
    const created = await fetch(`${BASE}/api/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader() },
      body: JSON.stringify({ title: 'authenticated note' }),
    });
    check('authenticated note creation works', created.status === 201, `status ${created.status}`);

    const anonWrite = await fetch(`${BASE}/api/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'should not work' }),
    });
    check('unauthenticated write is rejected', anonWrite.status === 401, `status ${anonWrite.status}`);

    // -------------------------------------------------------- rate limit
    // Ten consecutive failures lock the client out.
    let limited = false;
    for (let i = 0; i < 14; i++) {
      const res = await fetch(`${BASE}/api/stats`, {
        headers: { Authorization: authHeader(USER, `bad-${i}`) },
      });
      if (res.status === 429) {
        limited = true;
        break;
      }
    }
    check('repeated failures trigger a rate limit', limited);

    const blocked = await fetch(`${BASE}/api/stats`, { headers: { Authorization: authHeader() } });
    check('correct credentials are blocked while locked out', blocked.status === 429, `status ${blocked.status}`);

    console.log(`\n  ${passed} passed, ${failed} failed\n`);
  } finally {
    // Stop the server and wait for it to release the database file before
    // removing the directory, otherwise Windows refuses the delete.
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);

    const fs = require('node:fs');
    try {
      fs.rmSync(path.join(require('node:os').tmpdir(), 'keepnet-authtest'), {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200,
      });
    } catch {
      /* a leftover temp dir is harmless */
    }
  }

  process.exit(failed === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('harness crashed:', err);
  process.exit(1);
});
