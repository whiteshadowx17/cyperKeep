'use strict';

const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const { renderBody, toPlainText, deriveTitle, stripLeadingTitle } = require('./markdown');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.KEEPNET_DATA_DIR
  ? path.resolve(process.env.KEEPNET_DATA_DIR)
  : path.join(ROOT, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'keepnet.db');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new DatabaseSync(DB_FILE);

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA busy_timeout = 5000');

db.exec(`
  CREATE TABLE IF NOT EXISTS notes (
    id            TEXT PRIMARY KEY,
    title         TEXT    NOT NULL DEFAULT '',
    body          TEXT    NOT NULL DEFAULT '',
    checklist     TEXT    NOT NULL DEFAULT '[]',
    checklist_mode INTEGER NOT NULL DEFAULT 0,
    color         TEXT    NOT NULL DEFAULT 'default',
    pinned        INTEGER NOT NULL DEFAULT 0,
    archived      INTEGER NOT NULL DEFAULT 0,
    trashed       INTEGER NOT NULL DEFAULT 0,
    version       INTEGER NOT NULL DEFAULT 1,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_notes_state    ON notes (trashed, archived, pinned);
  CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes (updated_at DESC);

  CREATE TABLE IF NOT EXISTS labels (
    id         TEXT PRIMARY KEY,
    name       TEXT    NOT NULL UNIQUE,
    color      TEXT    NOT NULL DEFAULT 'blue',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS note_labels (
    note_id  TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
    label_id TEXT NOT NULL REFERENCES labels (id) ON DELETE CASCADE,
    PRIMARY KEY (note_id, label_id)
  );

  CREATE TABLE IF NOT EXISTS attachments (
    id            TEXT PRIMARY KEY,
    note_id       TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
    stored_name   TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime          TEXT NOT NULL,
    size          INTEGER NOT NULL,
    created_at    INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_attachments_note ON attachments (note_id);

  CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

// Full-text search index over note content, kept in sync by SQLite triggers.
db.exec(`
  CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
    title, body, checklist,
    content='notes',
    content_rowid='rowid',
    tokenize='unicode61 remove_diacritics 2'
  );

  CREATE TRIGGER IF NOT EXISTS notes_fts_ai AFTER INSERT ON notes BEGIN
    INSERT INTO notes_fts(rowid, title, body, checklist)
    VALUES (new.rowid, new.title, new.body, new.checklist);
  END;

  CREATE TRIGGER IF NOT EXISTS notes_fts_ad AFTER DELETE ON notes BEGIN
    INSERT INTO notes_fts(notes_fts, rowid, title, body, checklist)
    VALUES ('delete', old.rowid, old.title, old.body, old.checklist);
  END;

  CREATE TRIGGER IF NOT EXISTS notes_fts_au AFTER UPDATE ON notes BEGIN
    INSERT INTO notes_fts(notes_fts, rowid, title, body, checklist)
    VALUES ('delete', old.rowid, old.title, old.body, old.checklist);
    INSERT INTO notes_fts(rowid, title, body, checklist)
    VALUES (new.rowid, new.title, new.body, new.checklist);
  END;
`);

db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)').run('revision', '0');

/* ---------------------------------------------------------- migrations */

/**
 * Add any columns introduced after a database was first created.
 * Keeps upgrades non-destructive for an existing installation.
 */
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('notes', 'checklist_mode', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('notes', 'version', 'INTEGER NOT NULL DEFAULT 1');

/* ------------------------------------------------------------------ utils */

const now = () => Date.now();
const newId = () => crypto.randomUUID();

function plain(row) {
  return row ? { ...row } : row;
}

function parseChecklist(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.text === 'string')
      .map((item) => ({
        id: typeof item.id === 'string' && item.id ? item.id : newId(),
        text: item.text,
        done: Boolean(item.done),
      }));
  } catch {
    return [];
  }
}

function serializeChecklist(items) {
  if (!Array.isArray(items)) return '[]';
  const clean = items
    .filter((item) => item && typeof item.text === 'string' && item.text.trim() !== '')
    .map((item) => ({
      id: typeof item.id === 'string' && item.id ? item.id : newId(),
      text: String(item.text).slice(0, 4000),
      done: Boolean(item.done),
    }));
  return JSON.stringify(clean);
}

function bumpRevision() {
  db.prepare(
    `UPDATE meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'revision'`
  ).run();
  return getRevision();
}

function getRevision() {
  const row = db.prepare(`SELECT value FROM meta WHERE key = 'revision'`).get();
  return row ? Number(row.value) : 0;
}

/* ------------------------------------------------------------------ notes */

const NOTE_COLUMNS = `
  n.id, n.title, n.body, n.checklist, n.checklist_mode, n.color,
  n.pinned, n.archived, n.trashed, n.version,
  n.created_at, n.updated_at
`;

function labelsForNote(noteId) {
  return db
    .prepare(
      `SELECT l.id, l.name, l.color
         FROM labels l
         JOIN note_labels nl ON nl.label_id = l.id
        WHERE nl.note_id = ?
        ORDER BY l.name`
    )
    .all(noteId)
    .map(plain);
}

function attachmentsForNote(noteId) {
  return db
    .prepare(
      `SELECT id, stored_name, original_name, mime, size, created_at
         FROM attachments
        WHERE note_id = ?
        ORDER BY created_at`
    )
    .all(noteId)
    .map(plain);
}

function hydrate(row) {
  if (!row) return null;
  const note = plain(row);
  note.checklist = parseChecklist(note.checklist);
  note.checklistMode = Boolean(note.checklist_mode);
  note.pinned = Boolean(note.pinned);
  note.archived = Boolean(note.archived);
  note.trashed = Boolean(note.trashed);
  note.labels = labelsForNote(note.id);
  note.attachments = attachmentsForNote(note.id);

  // When the title was promoted from the first line of the body, the card
  // shows the remainder only — otherwise the same line appears twice.
  const remainder = stripLeadingTitle(note.body, note.title);
  note.preview = toPlainText(remainder, 400);
  note.bodyHtml = renderBody(remainder);
  note.checklistText = note.checklist.map((i) => i.text).join(' ');
  return note;
}

function setNoteLabels(noteId, labels) {
  db.prepare('DELETE FROM note_labels WHERE note_id = ?').run(noteId);
  if (!Array.isArray(labels)) return;
  const insert = db.prepare(
    'INSERT OR IGNORE INTO note_labels (note_id, label_id) VALUES (?, ?)'
  );
  for (const label of labels) {
    const id = typeof label === 'string' ? label : label && label.id;
    if (!id) continue;
    const exists = db.prepare('SELECT id FROM labels WHERE id = ?').get(id);
    if (exists) insert.run(noteId, id);
  }
}

const VALID_COLORS = new Set([
  'default', 'gray', 'red', 'orange', 'yellow',
  'green', 'teal', 'blue', 'purple', 'pink',
]);

function normalizeColor(color) {
  return VALID_COLORS.has(color) ? color : 'default';
}

/**
 * FTS5 query syntax is user input; neutralise it so a stray quote or an
 * operator cannot throw a SQL error. Each term becomes a prefix term.
 */
function buildMatchQuery(search) {
  const terms = String(search || '')
    .replace(/["*()]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    .slice(0, 12);
  if (terms.length === 0) return null;
  return terms.map((t) => `"${t}"*`).join(' AND ');
}

function listNotes({ view = 'notes', search = '', label = '', limit = 500 } = {}) {
  const where = [];
  const params = [];

  if (view === 'trash') {
    where.push('n.trashed = 1');
  } else if (view === 'archive') {
    where.push('n.trashed = 0 AND n.archived = 1');
  } else {
    where.push('n.trashed = 0 AND n.archived = 0');
  }

  const match = buildMatchQuery(search);
  let useFts = false;
  if (match) {
    useFts = true;
  }

  let sql;
  if (useFts) {
    sql = `
      SELECT ${NOTE_COLUMNS}
        FROM notes n
        JOIN notes_fts f ON f.rowid = n.rowid
       WHERE ${where.join(' AND ')}
         AND notes_fts MATCH ?
    `;
    params.push(match);
  } else {
    sql = `
      SELECT ${NOTE_COLUMNS}
        FROM notes n
       WHERE ${where.join(' AND ')}
    `;
  }

  if (label) {
    sql += `
       AND EXISTS (
         SELECT 1 FROM note_labels nl
          WHERE nl.note_id = n.id AND nl.label_id = ?
       )
    `;
    params.push(label);
  }

  sql += ' ORDER BY n.pinned DESC, n.updated_at DESC LIMIT ?';
  params.push(Math.min(Number(limit) || 500, 2000));

  const rows = db.prepare(sql).all(...params);
  const notes = rows.map(hydrate);

  // FTS index can lag a hair behind writes on some builds; fall back to a
  // LIKE scan so a just-created note is always findable by search.
  if (useFts && notes.length === 0) {
    const like = `%${String(search).trim().replace(/[%_]/g, (m) => '\\' + m)}%`;
    let fallbackSql = `
      SELECT ${NOTE_COLUMNS}
        FROM notes n
       WHERE ${where.join(' AND ')}
         AND (n.title LIKE ? ESCAPE '\\' OR n.body LIKE ? ESCAPE '\\' OR n.checklist LIKE ? ESCAPE '\\')
    `;
    const fallbackParams = [like, like, like];
    if (label) {
      fallbackSql += `
         AND EXISTS (
           SELECT 1 FROM note_labels nl
            WHERE nl.note_id = n.id AND nl.label_id = ?
         )
      `;
      fallbackParams.push(label);
    }
    fallbackSql += ' ORDER BY n.pinned DESC, n.updated_at DESC LIMIT ?';
    fallbackParams.push(Math.min(Number(limit) || 500, 2000));
    return db.prepare(fallbackSql).all(...fallbackParams).map(hydrate);
  }

  return notes;
}

function getNote(id) {
  const row = db
    .prepare(`SELECT ${NOTE_COLUMNS} FROM notes n WHERE n.id = ?`)
    .get(id);
  return hydrate(row);
}

function createNote(input = {}) {
  const id = newId();
  const ts = now();
  const body = String(input.body ?? '').slice(0, 200000);
  const checklist = serializeChecklist(input.checklist);
  const color = normalizeColor(input.color);

  // A note with a body but no title still needs something clickable,
  // so fall back to the first meaningful line of the content.
  let title = String(input.title ?? '').slice(0, 1000).trim();
  if (!title) title = deriveTitle(body);

  db.prepare(
    `INSERT INTO notes (id, title, body, checklist, checklist_mode, color, pinned, archived, trashed, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 1, ?, ?)`
  ).run(
    id,
    title,
    body,
    checklist,
    input.checklistMode ? 1 : 0,
    color,
    ts,
    ts
  );

  if (Array.isArray(input.labels) && input.labels.length) {
    setNoteLabels(id, input.labels);
  }

  bumpRevision();
  return getNote(id);
}

const EDITABLE = {
  title: 'title',
  body: 'body',
  checklist: 'checklist',
  color: 'color',
};

function updateNote(id, patch = {}) {
  const existing = getNote(id);
  if (!existing) return null;

  const sets = [];
  const params = [];

  if (patch.title !== undefined) {
    sets.push('title = ?');
    let t = String(patch.title).slice(0, 1000).trim();
    // If the title was cleared but there is body text, derive one so the
    // card stays identifiable in the grid.
    if (!t) {
      const source = patch.body !== undefined ? patch.body : existing.body;
      t = deriveTitle(source);
    }
    params.push(t);
  }
  if (patch.body !== undefined) {
    sets.push('body = ?');
    params.push(String(patch.body).slice(0, 200000));
  }
  if (patch.checklist !== undefined) {
    sets.push('checklist = ?');
    params.push(serializeChecklist(patch.checklist));
  }
  if (patch.checklistMode !== undefined) {
    sets.push('checklist_mode = ?');
    params.push(patch.checklistMode ? 1 : 0);
  }
  if (patch.color !== undefined) {
    sets.push('color = ?');
    params.push(normalizeColor(patch.color));
  }
  for (const flag of ['pinned', 'archived', 'trashed']) {
    if (patch[flag] !== undefined) {
      sets.push(`${flag} = ?`);
      params.push(patch[flag] ? 1 : 0);
    }
  }

  if (sets.length) {
    sets.push('updated_at = ?');
    params.push(now());
    sets.push('version = version + 1');
    params.push(id);
    db.prepare(`UPDATE notes SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  }

  if (Array.isArray(patch.labels)) {
    setNoteLabels(id, patch.labels);
  }

  bumpRevision();
  return getNote(id);
}

/**
 * Permanently remove a note and everything attached to it.
 * Soft delete (move to trash) is done through updateNote({ trashed: 1 }).
 */
function deleteNote(id) {
  const result = db.prepare('DELETE FROM notes WHERE id = ?').run(id);
  if (result.changes > 0) bumpRevision();
  return result.changes > 0;
}

/* ----------------------------------------------------------------- labels */

function listLabels() {
  return db
    .prepare(
      `SELECT l.id, l.name, l.color,
              (SELECT COUNT(*) FROM note_labels nl
                 JOIN notes n ON n.id = nl.note_id
                WHERE nl.label_id = l.id AND n.trashed = 0) AS count
         FROM labels l
        ORDER BY l.name`
    )
    .all()
    .map(plain);
}

function createLabel(input = {}) {
  const name = String(input.name ?? '').trim().slice(0, 120);
  if (!name) throw new Error('Label name is required');
  const color = normalizeColor(input.color === 'default' ? 'blue' : input.color);
  const id = newId();
  const ts = now();

  const existing = db.prepare('SELECT id FROM labels WHERE name = ?').get(name);
  if (existing) {
    db.prepare('UPDATE labels SET color = ? WHERE id = ?').run(color, existing.id);
    bumpRevision();
    return listLabels().find((l) => l.id === existing.id);
  }

  db.prepare('INSERT INTO labels (id, name, color, created_at) VALUES (?, ?, ?, ?)').run(
    id, name, color, ts
  );
  bumpRevision();
  return listLabels().find((l) => l.id === id);
}

function deleteLabel(id) {
  const result = db.prepare('DELETE FROM labels WHERE id = ?').run(id);
  if (result.changes > 0) bumpRevision();
  return result.changes > 0;
}

/* ------------------------------------------------------------ attachments */

function createAttachment({ note_id, stored_name, original_name, mime, size }) {
  const id = newId();
  const ts = now();
  db.prepare(
    `INSERT INTO attachments (id, note_id, stored_name, original_name, mime, size, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, note_id, stored_name, original_name, mime, size, ts);
  bumpRevision();
  return plain(
    db
      .prepare(
        `SELECT id, stored_name, original_name, mime, size, created_at
           FROM attachments WHERE id = ?`
      )
      .get(id)
  );
}

function getAttachment(id) {
  return plain(db.prepare('SELECT * FROM attachments WHERE id = ?').get(id));
}

function deleteAttachment(id) {
  const row = getAttachment(id);
  if (!row) return false;
  const result = db.prepare('DELETE FROM attachments WHERE id = ?').run(id);
  if (result.changes > 0) {
    try {
      fs.unlinkSync(path.join(UPLOAD_DIR, row.stored_name));
    } catch {
      /* file already gone — nothing to clean up */
    }
    bumpRevision();
  }
  return result.changes > 0;
}

/* ------------------------------------------------------------------ stats */

function stats() {
  const row = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM notes WHERE trashed = 0 AND archived = 0) AS active,
         (SELECT COUNT(*) FROM notes WHERE trashed = 0 AND archived = 1) AS archived,
         (SELECT COUNT(*) FROM notes WHERE trashed = 1) AS trashed,
         (SELECT COUNT(*) FROM labels) AS labels`
    )
    .get();
  return plain(row);
}

module.exports = {
  db,
  DATA_DIR,
  UPLOAD_DIR,
  DB_FILE,
  newId,
  listNotes,
  getNote,
  createNote,
  updateNote,
  deleteNote,
  listLabels,
  createLabel,
  deleteLabel,
  createAttachment,
  getAttachment,
  deleteAttachment,
  stats,
  bumpRevision,
  getRevision,
  parseChecklist,
  serializeChecklist,
};
