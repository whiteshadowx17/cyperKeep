'use strict';
// Upload test helper: attaches an image to a note via multipart/form-data.
const BASE = process.env.BASE || 'http://localhost:3000';

// A 1x1 transparent PNG, generated in memory so the test needs no fixture
// file on disk.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

async function main() {
  // Create a note to attach to, so the test does not depend on the state
  // of the database left behind by other tests.
  const created = await (
    await fetch(`${BASE}/api/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'upload test note' }),
    })
  ).json();
  const noteId = created.note.id;

  const form = new FormData();
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'pixel.png');

  const res = await fetch(`${BASE}/api/notes/${noteId}/attachments`, {
    method: 'POST',
    body: form,
  });
  const json = await res.json();
  console.log('status:', res.status);
  console.log('attachment:', JSON.stringify(json.attachment, null, 2));

  if (json.attachment && json.attachment.stored_name) {
    const img = await fetch(`${BASE}/uploads/${json.attachment.stored_name}`);
    console.log('image fetch status:', img.status, 'bytes:', (await img.arrayBuffer()).byteLength);
  }

  // Reject a non-image upload.
  const bad = new FormData();
  bad.append('file', new Blob([Buffer.from('#!/bin/sh')], { type: 'text/plain' }), 'evil.sh');
  const badRes = await fetch(`${BASE}/api/notes/${noteId}/attachments`, {
    method: 'POST',
    body: bad,
  });
  console.log('non-image upload status:', badRes.status, await badRes.text());

  // Clean up the note created for this test.
  await fetch(`${BASE}/api/notes/${noteId}/permanent`, { method: 'DELETE' });
  console.log('cleaned up test note');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
