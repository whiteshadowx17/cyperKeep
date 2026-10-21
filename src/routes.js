'use strict';

const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const multer = require('multer');

const store = require('./db');
const events = require('./events');

const router = express.Router();

/* ------------------------------------------------------------- utilities */

function asyncRoute(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

/** Announce a change to every other device on the network. */
function notify(type, noteId) {
  events.broadcast('note-changed', {
    type,
    noteId: noteId ?? null,
    revision: store.getRevision(),
  });
}

/* ----------------------------------------------------------------- notes */

router.get('/notes', (req, res) => {
  const view = ['notes', 'archive', 'trash'].includes(req.query.view)
    ? req.query.view
    : 'notes';
  const notes = store.listNotes({
    view,
    search: req.query.search || '',
    label: req.query.label || '',
    limit: req.query.limit,
  });
  res.json({ notes, revision: store.getRevision() });
});

router.get('/notes/:id', (req, res) => {
  const note = store.getNote(req.params.id);
  if (!note) return res.status(404).json({ error: 'Note not found' });
  res.json({ note });
});

router.post('/notes', (req, res) => {
  const note = store.createNote(req.body || {});
  notify('created', note.id);
  res.status(201).json({ note });
});

router.patch('/notes/:id', (req, res) => {
  const note = store.updateNote(req.params.id, req.body || {});
  if (!note) return res.status(404).json({ error: 'Note not found' });
  notify('updated', note.id);
  res.json({ note });
});

/**
 * Move a note to the trash. The note itself is kept so it can be restored;
 * use DELETE /notes/:id/permanent to remove it for good.
 */
router.delete('/notes/:id', (req, res) => {
  const note = store.getNote(req.params.id);
  if (!note) return res.status(404).json({ error: 'Note not found' });
  store.updateNote(req.params.id, { trashed: 1, archived: 0 });
  notify('trashed', note.id);
  res.json({ ok: true, trashed: true });
});

/** Restore a note out of the trash. */
router.post('/notes/:id/restore', (req, res) => {
  const note = store.updateNote(req.params.id, { trashed: 0 });
  if (!note) return res.status(404).json({ error: 'Note not found' });
  notify('restored', note.id);
  res.json({ note });
});

/** Erase a note permanently. Only reachable from the trash view. */
router.delete('/notes/:id/permanent', (req, res) => {
  const note = store.getNote(req.params.id);
  if (!note) return res.status(404).json({ error: 'Note not found' });
  store.deleteNote(req.params.id);
  notify('deleted', note.id);
  res.json({ ok: true });
});

/* ---------------------------------------------------------------- labels */

router.get('/labels', (req, res) => {
  res.json({ labels: store.listLabels() });
});

router.post('/labels', (req, res) => {
  try {
    const label = store.createLabel(req.body || {});
    notify('labels-changed', null);
    res.status(201).json({ label });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/labels/:id', (req, res) => {
  const ok = store.deleteLabel(req.params.id);
  if (!ok) return res.status(404).json({ error: 'Label not found' });
  notify('labels-changed', null);
  res.json({ ok: true });
});

/* ----------------------------------------------------------- attachments */

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, store.UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).slice(0, 12);
    cb(null, `${store.newId()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    // SVG is deliberately excluded: it can carry inline script, and these
    // files are served from the same origin as the app.
    const allowed = /^image\/(png|jpe?g|gif|webp|bmp|avif)$/i;
    if (allowed.test(file.mimetype)) return cb(null, true);
    const err = new Error('Only image attachments are supported (png, jpg, gif, webp, bmp, avif)');
    err.status = 400;
    cb(err);
  },
});

router.post(
  '/notes/:id/attachments',
  upload.single('file'),
  asyncRoute((req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const note = store.getNote(req.params.id);
    if (!note) {
      fs.unlinkSync(path.join(store.UPLOAD_DIR, req.file.filename));
      return res.status(404).json({ error: 'Note not found' });
    }
    const attachment = store.createAttachment({
      note_id: note.id,
      stored_name: req.file.filename,
      original_name: req.file.originalname,
      mime: req.file.mimetype,
      size: req.file.size,
    });
    notify('updated', note.id);
    res.status(201).json({ attachment });
  })
);

router.delete('/attachments/:id', (req, res) => {
  const attachment = store.getAttachment(req.params.id);
  const ok = store.deleteAttachment(req.params.id);
  if (!ok) return res.status(404).json({ error: 'Attachment not found' });
  notify('updated', attachment ? attachment.note_id : null);
  res.json({ ok: true });
});

/* -------------------------------------------------------------- live sync */

router.get('/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  res.write(
    `event: hello\ndata: ${JSON.stringify({ revision: store.getRevision() })}\n\n`
  );
  events.addClient(res);
  req.on('close', () => events.removeClient(res));
});

/* ------------------------------------------------------------------ stats */

router.get('/stats', (req, res) => {
  res.json({ ...store.stats(), clients: events.clientCount(), revision: store.getRevision() });
});

module.exports = router;
