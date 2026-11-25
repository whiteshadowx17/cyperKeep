'use strict';

/**
 * Integration test for the Keep.Cyper API.
 * Usage:  node test/api.test.js        (server must be running on BASE)
 */

const BASE = process.env.BASE || 'http://localhost:3000';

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

async function req(method, path, body, raw = false) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    if (body instanceof FormData) {
      opts.body = body;
    } else {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
  }
  const res = await fetch(`${BASE}${path}`, opts);
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* empty body */
  }
  return raw ? { res, json } : json;
}

async function run() {
  console.log('\nKeep.Cyper API tests\n');

  // Notes created by this run, so cleanup never touches real user data.
  const owned = new Set();
  const track = (note) => {
    if (note && note.id) owned.add(note.id);
    return note;
  };
  // A label name unique to this run, so pre-existing labels cannot skew
  // the counts asserted below.
  const labelName = `__test_${Date.now().toString(36)}__`;

  /* ---------------------------------------------------------- create */
  const created = await req('POST', '/api/notes', {
    title: 'Shopping list',
    body: 'Remember **milk** and eggs',
    color: 'yellow',
  });
  const noteId = track(created.note)?.id;
  check('POST /api/notes returns a note', !!noteId);
  check('note keeps its title', created.note?.title === 'Shopping list');
  check('note keeps its colour', created.note?.color === 'yellow');
  check('note gets a version', created.note?.version === 1);

  /* -------------------------------------------------- auto-title */
  const untitled = await req('POST', '/api/notes', {
    body: 'A body with no title at all',
  });
  track(untitled.note);
  check('title derived from body when omitted', untitled.note?.title === 'A body with no title at all');

  const md = await req('POST', '/api/notes', {
    body: '# Heading line\n\nSome text',
  });
  track(md.note);
  check('derived title strips markdown markers', md.note?.title === 'Heading line', md.note?.title);

  /* ---------------------------------------------------------- markdown */
  check('body rendered to html', /<strong>milk<\/strong>/.test(created.note?.bodyHtml || ''));

  const xss = await req('POST', '/api/notes', {
    title: '<img src=x onerror=alert(1)>',
    body: '<script>alert("xss")</script> and <b>bold</b>',
  });
  track(xss.note);
  check('script tags are escaped in body html', !/<script>/i.test(xss.note?.bodyHtml || ''), xss.note?.bodyHtml);
  // Titles are stored verbatim as plain text and rendered with textContent
  // on the client, so the raw value must survive the round-trip unchanged.
  check('title is stored verbatim as plain text', xss.note?.title === '<img src=x onerror=alert(1)>', xss.note?.title);
  const clientJs = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'app.js'), 'utf8');
  check('client renders titles via textContent, not innerHTML',
    !/html:\s*[^,]*\.title/.test(clientJs));

  /* ---------------------------------------------------------- checklist */
  const listNote = await req('POST', '/api/notes', {
    title: 'Chores',
    checklistMode: true,
    checklist: [
      { id: 'c1', text: 'Dishes', done: false },
      { id: 'c2', text: 'Vacuum', done: true },
    ],
  });
  track(listNote.note);
  check('checklist round-trips', listNote.note?.checklist?.length === 2);
  check('checklist preserves done state', listNote.note?.checklist?.[1]?.done === true);
  check('checklist mode persists', listNote.note?.checklistMode === true);

  /* ---------------------------------------------------------- update */
  const patched = await req('PATCH', `/api/notes/${noteId}`, {
    title: 'Shopping list v2',
    pinned: true,
  });
  check('PATCH updates the title', patched.note?.title === 'Shopping list v2');
  check('PATCH updates pinned', patched.note?.pinned === true);
  check('PATCH bumps the version', patched.note?.version === 2);

  /* ---------------------------------------------------------- search */
  const s1 = await req('GET', '/api/notes?search=milk');
  check('search finds note by body word', s1.notes?.some((n) => n.id === noteId));
  const s2 = await req('GET', '/api/notes?search=eggs');
  check('search finds note by second word', s2.notes?.some((n) => n.id === noteId));
  const s3 = await req('GET', '/api/notes?search=nothingmatchesthis');
  check('search excludes non-matching notes', !s3.notes?.some((n) => n.id === noteId));
  const s4 = await req('GET', '/api/notes?search=Dishes');
  check('search covers checklist text', s4.notes?.some((n) => n.id === listNote.note.id));
  const s5 = await req('GET', '/api/notes?search=Shopping');
  check('search covers title', s5.notes?.some((n) => n.id === noteId));

  // Hostile FTS input must not error out.
  const s6 = await req('GET', '/api/notes?search=%22%2A%28%29');
  check('hostile search input is handled', Array.isArray(s6.notes));
  const s7 = await req('GET', '/api/notes?search=AND%20OR%20NOT');
  check('search with operators is handled', Array.isArray(s7.notes));

  /* ---------------------------------------------------------- labels */
  const label = await req('POST', '/api/labels', { name: labelName, color: 'red' });
  const labelId = label.label?.id;
  check('POST /api/labels creates a label', !!labelId);
  check('label keeps its colour', label.label?.color === 'red');

  const dupe = await req('POST', '/api/labels', { name: labelName, color: 'blue' });
  check('duplicate label name is reused, not duplicated', dupe.label?.id === labelId);

  const emptyLabel = await req('POST', '/api/labels', { name: '   ' });
  check('blank label name is rejected', !!emptyLabel.error);

  const withLabel = await req('PATCH', `/api/notes/${noteId}`, {
    labels: [{ id: labelId }],
  });
  check('note receives the label', withLabel.note?.labels?.[0]?.id === labelId);

  const byLabel = await req('GET', `/api/notes?label=${labelId}`);
  check('notes can be filtered by label', byLabel.notes?.some((n) => n.id === noteId));

  const labelList = await req('GET', '/api/labels');
  const counted = labelList.labels?.find((l) => l.id === labelId);
  check('label count reflects attached notes', counted?.count === 1, `count=${counted?.count}`);

  /* ---------------------------------------------------------- archive */
  const archived = await req('PATCH', `/api/notes/${noteId}`, { archived: true });
  check('note can be archived', archived.note?.archived === true);
  const archView = await req('GET', '/api/notes?view=archive');
  check('archived note appears in archive view', archView.notes?.some((n) => n.id === noteId));
  const notesView = await req('GET', '/api/notes?view=notes');
  check('archived note is hidden from notes view', !notesView.notes?.some((n) => n.id === noteId));
  await req('PATCH', `/api/notes/${noteId}`, { archived: false });

  /* ---------------------------------------------------- trash / restore */
  const trashed = await req('DELETE', `/api/notes/${noteId}`);
  check('DELETE soft-deletes the note', trashed?.ok === true);
  const trashView = await req('GET', '/api/notes?view=trash');
  check('trashed note appears in trash view', trashView?.notes?.some((n) => n.id === noteId));
  const stillThere = await req('GET', `/api/notes/${noteId}`);
  check('trashed note still exists in the database', !!stillThere?.note);
  const notesView2 = await req('GET', '/api/notes?view=notes');
  check('trashed note is hidden from notes view', !notesView2?.notes?.some((n) => n.id === noteId));

  const restored = await req('POST', `/api/notes/${noteId}/restore`);
  check('note can be restored', restored?.note?.trashed === false);
  const notesView3 = await req('GET', '/api/notes?view=notes');
  check('restored note returns to the notes view', notesView3?.notes?.some((n) => n.id === noteId));

  /* --------------------------------------------------- permanent delete */
  await req('DELETE', `/api/notes/${noteId}`);
  const gone = await req('DELETE', `/api/notes/${noteId}/permanent`);
  check('permanent delete succeeds', gone?.ok === true);
  const missing = await req('GET', `/api/notes/${noteId}`);
  check('permanently deleted note is gone', missing?.error === 'Note not found');

  /* ------------------------------------------------------- 404 handling */
  const nf = await req('GET', '/api/notes/does-not-exist');
  check('GET unknown note returns 404', nf?.error === 'Note not found');
  const nfp = await req('PATCH', '/api/notes/does-not-exist', { title: 'x' });
  check('PATCH unknown note returns 404', nfp?.error === 'Note not found');

  /* ---------------------------------------------------------- validation */
  const badColor = await req('POST', '/api/notes', { title: 'bad colour', color: 'chartreuse' });
  track(badColor.note);
  check('invalid colour falls back to default', badColor?.note?.color === 'default');
  const badFlag = await req('PATCH', `/api/notes/${listNote.note.id}`, { pinned: 'yes' });
  check('truthy flags are coerced to boolean', badFlag?.note?.pinned === true);

  /* ---------------------------------------------------------- stats */
  const stats = await req('GET', '/api/stats');
  check('stats reports active notes', typeof stats?.active === 'number');
  check('stats reports a revision counter', typeof stats?.revision === 'number');

  /* ---------------------------------------------------------- SSE */
  // The probe note is created while the stream is open, so its id is only
  // known after the push event arrives — record it in an outer variable.
  let probeId = null;

  const sseResult = await new Promise((resolve) => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      resolve({ ok: false, reason: 'timeout' });
    }, 5000);

    (async () => {
      const res = await fetch(`${BASE}/api/events`, { signal: controller.signal });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let sawHello = false;

      // After the handshake, create a note and expect a push event.
      (async () => {
        await new Promise((r) => setTimeout(r, 300));
        const probe = await req('POST', '/api/notes', { title: 'live sync probe' });
        probeId = probe?.note?.id ?? null;
      })();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        if (buf.includes('event: hello')) sawHello = true;
        if (buf.includes('event: note-changed')) {
          clearTimeout(timer);
          controller.abort();
          resolve({ ok: true, sawHello });
          return;
        }
      }
      clearTimeout(timer);
      resolve({ ok: false, reason: 'stream ended', sawHello });
    })().catch(() => {
      clearTimeout(timer);
      resolve({ ok: false, reason: 'error' });
    });
  });
  check('SSE stream sends a hello event', sseResult.sawHello === true);
  check('SSE pushes a note-changed event', sseResult.ok === true);

  if (probeId) owned.add(probeId);

  /* ---------------------------------------------------------- cleanup */
  // Give the SSE probe a moment to register its id before cleaning up.
  for (let i = 0; i < 20 && !probeId; i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (probeId) owned.add(probeId);

  // Remove only the notes this run created, so real notes are never touched.
  for (const id of owned) {
    await req('DELETE', `/api/notes/${id}`);
    await req('DELETE', `/api/notes/${id}/permanent`);
  }
  if (labelId) {
    await req('DELETE', `/api/labels/${labelId}`);
  }

  console.log(`\n  ${passed} passed, ${failed} failed\n`);
  process.exit(failed === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('\nTest harness crashed:', err);
  process.exit(1);
});
