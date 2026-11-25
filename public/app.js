/* ============================================================
   Keep.Cyper — client
   ============================================================ */

const COLORS = [
  'default', 'gray', 'red', 'orange', 'yellow',
  'green', 'teal', 'blue', 'purple', 'pink',
];

const LABEL_COLORS = [
  'blue', 'green', 'teal', 'yellow', 'orange',
  'red', 'purple', 'pink', 'gray',
];

const COLOR_HEX = {
  default: '#ffffff',
  gray: '#e3e3e3',
  red: '#f28b82',
  orange: '#fbbc04',
  yellow: '#fdd663',
  green: '#81c995',
  teal: '#78d9ec',
  blue: '#a8c7fa',
  purple: '#c3aefc',
  pink: '#f7a8c4',
};

const VIEW_TITLES = {
  notes: 'Notes',
  archive: 'Archive',
  trash: 'Trash',
};

/* ================================ state ================================ */

const state = {
  view: 'notes',
  labelId: null,
  search: '',
  notes: [],
  labels: [],
  stats: { active: 0, archived: 0, trashed: 0, labels: 0 },
  editing: null,          // note object being edited (stable identity)
  isNew: false,
  saveTimer: null,
  source: null,           // EventSource
};

/* =============================== helpers =============================== */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'dataset') {
      Object.assign(node.dataset, value);
    } else if (value === true) {
      node.setAttribute(key, '');
    } else {
      node.setAttribute(key, value);
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(ts) {
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) {
    return 'Yesterday ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

function toast(message) {
  const node = el('div', { class: 'toast', text: message });
  $('#toastWrap').append(node);
  setTimeout(() => {
    node.style.transition = 'opacity .25s ease';
    node.style.opacity = '0';
    setTimeout(() => node.remove(), 260);
  }, 2200);
}

/**
 * UUID-ish id generator.
 *
 * crypto.randomUUID() is only exposed in secure contexts, and this app is
 * reached over plain http://192.168.x.x — so it is unavailable on exactly
 * the network this is designed for. Fall back to getRandomValues, then to
 * a time+counter combination.
 */
let idCounter = 0;
function uid() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') {
    try {
      return c.randomUUID();
    } catch { /* fall through */ }
  }
  if (c && typeof c.getRandomValues === 'function') {
    const bytes = c.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  idCounter += 1;
  return `id-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/* ================================ api ================================ */

async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    headers: options.body && !(options.body instanceof FormData)
      ? { 'Content-Type': 'application/json' }
      : undefined,
    ...options,
    body:
      options.body && !(options.body instanceof FormData)
        ? JSON.stringify(options.body)
        : options.body,
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data && data.error) message = data.error;
    } catch { /* non-JSON error body */ }
    throw new Error(message);
  }
  return res.status === 204 ? null : res.json();
}

/* ============================== rendering ============================== */

function renderLabels() {
  const list = $('#labelList');
  list.textContent = '';
  $('#noLabels').hidden = state.labels.length > 0;

  for (const label of state.labels) {
    const item = el(
      'button',
      {
        class: 'nav-item' + (state.labelId === label.id ? ' active' : ''),
        onclick: () => {
          state.labelId = state.labelId === label.id ? null : label.id;
          state.view = 'notes';
          load();
        },
      },
      el('span', { class: 'dot-label', style: `background:${COLOR_HEX[label.color] || COLOR_HEX.blue}` }),
      el('span', { text: label.name }),
      el('span', { class: 'count', text: label.count ? String(label.count) : '' })
    );
    list.append(item);
  }
}

function renderCounts() {
  $('#countNotes').textContent = state.stats.active ? String(state.stats.active) : '';
  $('#countArchive').textContent = state.stats.archived ? String(state.stats.archived) : '';
  $('#countTrash').textContent = state.stats.trashed ? String(state.stats.trashed) : '';
}

function noteCard(note) {
  const card = el('article', {
    class: `card c-${note.color}` + (note.pinned ? ' pinned' : ''),
    dataset: { id: note.id },
  });

  card.addEventListener('click', (ev) => {
    if (ev.target.closest('button')) return;
    openEditor(note.id);
  });

  const titleText = note.title || 'Untitled note';
  card.append(
    el('h3', {
      class: 'card-title' + (note.title ? '' : ' untitled'),
      text: titleText,
    })
  );

  if (note.preview) {
    card.append(el('div', { class: 'card-text', html: note.bodyHtml || `<p>${escapeHtml(note.preview)}</p>` }));
  }

  if (note.checklist && note.checklist.length) {
    const ul = el('ul', { class: 'card-checklist' });
    for (const item of note.checklist) {
      ul.append(
        el(
          'li',
          { class: item.done ? 'done' : '' },
          el('span', { class: 'box' }),
          el('span', { class: 'txt', text: item.text })
        )
      );
    }
    card.append(ul);
  }

  if (note.attachments && note.attachments.length) {
    const imgs = el('div', { class: 'card-images' });
    for (const att of note.attachments) {
      imgs.append(
        el('img', {
          src: `/uploads/${att.stored_name}`,
          alt: att.original_name,
          loading: 'lazy',
        })
      );
    }
    card.append(imgs);
  }

  if (note.labels && note.labels.length) {
    const wrap = el('div', { class: 'card-labels' });
    for (const label of note.labels) {
      wrap.append(
        el(
          'span',
          { class: 'card-label' },
          el('span', { class: 'swatch', style: `background:${COLOR_HEX[label.color] || COLOR_HEX.blue}` }),
          label.name
        )
      );
    }
    card.append(wrap);
  }

  const actions = el('div', { class: 'card-actions' });

  if (state.view === 'trash') {
    actions.append(
      iconButton('Restore', 'M9 14 4 9l5-5M4 9h9a7 7 0 0 1 7 7v4', async (ev) => {
        ev.stopPropagation();
        await api(`/notes/${note.id}/restore`, { method: 'POST' });
        toast('Note restored');
        await load();
      })
    );
    actions.append(
      iconButton('Delete forever', 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3', async (ev) => {
        ev.stopPropagation();
        if (!confirm('Permanently delete this note? This cannot be undone.')) return;
        await api(`/notes/${note.id}/permanent`, { method: 'DELETE' });
        toast('Note deleted forever');
        await load();
      })
    );
  } else {
    actions.append(
      iconButton(note.pinned ? 'Unpin' : 'Pin', 'M9 3h6l-1 6 4 3v2H6v-2l4-3-1-6z', async (ev) => {
        ev.stopPropagation();
        await api(`/notes/${note.id}`, { method: 'PATCH', body: { pinned: !note.pinned } });
        await load();
      })
    );
    actions.append(
      iconButton(note.archived ? 'Unarchive' : 'Archive', 'M3 5h18v4H3zM5 9v10h14V9', async (ev) => {
        ev.stopPropagation();
        await api(`/notes/${note.id}`, {
          method: 'PATCH',
          body: { archived: !note.archived },
        });
        toast(note.archived ? 'Note restored' : 'Note archived');
        await load();
      })
    );
    actions.append(
      iconButton('Delete', 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3', async (ev) => {
        ev.stopPropagation();
        await api(`/notes/${note.id}`, { method: 'DELETE' });
        toast('Moved to trash');
        await load();
      })
    );
  }

  card.append(
    el(
      'div',
      { class: 'card-foot' },
      el('span', { text: formatDate(note.updated_at) }),
      actions
    )
  );

  return card;
}

function iconButton(label, path, onClick) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', path);
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '2');
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  svg.append(p);
  return el('button', { class: 'icon-btn small', title: label, 'aria-label': label, onclick: onClick }, svg);
}

function renderGrid() {
  const grid = $('#grid');
  grid.textContent = '';

  const notes = state.notes;
  $('#emptyState').hidden = notes.length > 0;

  if (notes.length === 0) {
    let title = 'No notes yet';
    let sub = 'Tap the + button to create your first note.';
    if (state.search) {
      title = 'No matching notes';
      sub = `Nothing found for "${state.search}".`;
    } else if (state.view === 'archive') {
      title = 'Archive is empty';
      sub = 'Archived notes will appear here.';
    } else if (state.view === 'trash') {
      title = 'Trash is empty';
      sub = 'Deleted notes will appear here.';
    } else if (state.labelId) {
      title = 'No notes with this label';
      sub = 'Add this label to a note to see it here.';
    }
    $('#emptyTitle').textContent = title;
    $('#emptySub').textContent = sub;
  }

  for (const note of notes) grid.append(noteCard(note));
}

function renderViewTitle() {
  if (state.labelId) {
    const label = state.labels.find((l) => l.id === state.labelId);
    $('#viewTitle').textContent = label ? `Label: ${label.name}` : 'Notes';
  } else {
    $('#viewTitle').textContent = VIEW_TITLES[state.view] || 'Notes';
  }
}

function renderNav() {
  for (const btn of $$('.nav-item[data-view]')) {
    btn.classList.toggle('active', !state.labelId && btn.dataset.view === state.view);
  }
}

/* ================================ load ================================ */

let loadToken = 0;

async function load() {
  const token = ++loadToken;
  const params = new URLSearchParams();
  params.set('view', state.view);
  if (state.search) params.set('search', state.search);
  if (state.labelId) params.set('label', state.labelId);

  try {
    const [notesRes, labelsRes, statsRes] = await Promise.all([
      api(`/notes?${params}`),
      api('/labels'),
      api('/stats'),
    ]);
    if (token !== loadToken) return; // a newer request already landed
    state.notes = notesRes.notes;
    state.labels = labelsRes.labels;
    state.stats = statsRes;
    renderLabels();
    renderCounts();
    renderNav();
    renderViewTitle();
    renderGrid();
  } catch (err) {
    console.error(err);
    toast(err.message || 'Could not load notes');
  }
}

/* =============================== editor =============================== */

/**
 * Render a row of colour swatches.
 * `onPick` receives the chosen colour; the selected ring is managed here so
 * callers never need to rebuild the row themselves.
 */
function buildSwatches(container, colors, selected, onPick) {
  container.textContent = '';
  for (const color of colors) {
    const sw = el('button', {
      class: 'swatch' + (color === selected ? ' selected' : ''),
      style: `background:${COLOR_HEX[color]}`,
      title: color,
      'aria-label': `Colour ${color}`,
      dataset: { color },
    });
    sw.addEventListener('click', () => {
      for (const other of container.querySelectorAll('.swatch')) {
        other.classList.toggle('selected', other === sw);
      }
      onPick(color);
    });
    container.append(sw);
  }
}

function openEditor(noteId) {
  const note = state.notes.find((n) => n.id === noteId);
  if (!note) return;

  // Keep a single stable object identity for the whole editing session:
  // the checklist item closures capture it, so replacing it would orphan
  // them and silently drop edits.
  state.editing = {
    id: note.id,
    title: note.title || '',
    body: note.body || '',
    checklist: (note.checklist || []).map((i) => ({ ...i })),
    checklistMode: !!note.checklistMode,
    color: note.color || 'default',
    pinned: !!note.pinned,
    archived: !!note.archived,
    labels: (note.labels || []).map((l) => ({ id: l.id, name: l.name, color: l.color })),
    attachments: (note.attachments || []).map((a) => ({ ...a })),
    version: note.version,
    updated_at: note.updated_at,
    _original: snapshot(note),
  };
  state.isNew = false;

  $('#editorTitle').value = note.title || '';
  $('#editorBody').value = note.body || '';
  $('#editorBackdrop').hidden = false;
  document.body.style.overflow = 'hidden';

  renderEditorState();
  setListMode(state.editing.checklistMode);
  renderChecklist();
  renderEditorAttachments();

  setTimeout(() => $('#editorTitle').focus(), 50);
}

function openNewNote() {
  state.editing = {
    id: null,
    title: '',
    body: '',
    checklist: [],
    checklistMode: false,
    color: 'default',
    pinned: false,
    archived: false,
    labels: [],
    attachments: [],
    version: 1,
    updated_at: Date.now(),
    _original: null,
  };
  state.isNew = true;

  $('#editorTitle').value = '';
  $('#editorBody').value = '';
  $('#editorBackdrop').hidden = false;
  document.body.style.overflow = 'hidden';

  renderEditorState();
  setListMode(false);
  renderChecklist();
  renderEditorAttachments();

  setTimeout(() => $('#editorTitle').focus(), 50);
}

function closeEditor() {
  flushSave();
  $('#editorBackdrop').hidden = true;
  document.body.style.overflow = '';
  state.editing = null;
  state.isNew = false;
}

function renderEditorState() {
  const note = state.editing;
  if (!note) return;

  $('#editorStatus').textContent = state.view === 'trash' ? 'Trash' : state.isNew ? 'New note' : 'Note';
  $('#editorMeta').textContent = note.id
    ? `Edited ${formatDate(note.updated_at)} · v${note.version}`
    : 'Not saved yet';

  $('#pinBtn').classList.toggle('active', !!note.pinned);
  $('#archiveBtn').classList.toggle('active', !!note.archived);
  $('#deleteBtn').style.display = state.view === 'trash' ? 'none' : '';

  buildSwatches($('#swatches'), COLORS, note.color, (color) => {
    note.color = color;
    queueSave();
  });

  const labelWrap = $('#editorLabels');
  labelWrap.textContent = '';
  for (const label of state.labels) {
    const on = (note.labels || []).some((l) => l.id === label.id);
    const chip = el(
      'button',
      {
        class: 'label-chip' + (on ? ' on' : ''),
        onclick: () => {
          const list = note.labels || [];
          note.labels = on ? list.filter((l) => l.id !== label.id) : [...list, { id: label.id }];
          renderEditorState();
          queueSave();
        },
      },
      el('span', { class: 'swatch', style: `background:${COLOR_HEX[label.color] || COLOR_HEX.blue}` }),
      label.name
    );
    labelWrap.append(chip);
  }
}

/**
 * Switch a note between free text and checklist mode.
 *
 * Converting is lossless in both directions: existing body lines become
 * checklist items (stripping markdown bullet markers), and checklist items
 * become body lines when switching back. Nothing is silently discarded.
 */
function setListMode(on) {
  const note = state.editing;
  if (!note) return;

  if (on && !note.checklistMode) {
    const lines = String(note.body || '')
      .split('\n')
      .map((l) => l.replace(/^\s*[-*+]\s+\[[ xX]\]\s*/, '').replace(/^\s*[-*+]\s+/, '').trim())
      .filter((l) => l.length > 0);

    if (lines.length && (!note.checklist || note.checklist.length === 0)) {
      note.checklist = lines.map((text) => ({ id: uid(), text, done: false }));
    }
    note.body = '';
    $('#editorBody').value = '';
  } else if (!on && note.checklistMode) {
    const lines = (note.checklist || []).map((i) => `- [${i.done ? 'x' : ' '}] ${i.text}`);
    if (lines.length && !String(note.body || '').trim()) {
      note.body = lines.join('\n');
      $('#editorBody').value = note.body;
    }
  }

  note.checklistMode = on;
  $('#editorBody').style.display = on ? 'none' : '';
  $('#editorChecklist').style.display = on ? '' : 'none';
  $('#listToggleBtn').classList.toggle('on', on);
  $('#listToggleLabel').textContent = on ? 'Checklist mode' : 'Checklist';

  if (on) {
    renderChecklist();
    const first = $('#editorChecklist input');
    if (first) first.focus();
  }
}

function renderChecklist() {
  const list = $('#editorChecklist');
  list.textContent = '';
  const note = state.editing;
  if (!note) return;
  if (!Array.isArray(note.checklist)) note.checklist = [];

  note.checklist.forEach((item, index) => {
    const input = el('input', {
      type: 'text',
      value: item.text,
      placeholder: 'List item',
    });
    input.addEventListener('input', () => {
      item.text = input.value;
      queueSave();
    });
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        note.checklist.splice(index + 1, 0, { id: uid(), text: '', done: false });
        renderChecklist();
        const inputs = $$('#editorChecklist input');
        if (inputs[index + 1]) inputs[index + 1].focus();
      } else if (ev.key === 'Backspace' && input.value === '' && note.checklist.length > 1) {
        ev.preventDefault();
        note.checklist.splice(index, 1);
        renderChecklist();
        const inputs = $$('#editorChecklist input');
        const target = inputs[Math.min(index, inputs.length - 1)];
        if (target) target.focus();
      }
    });

    const box = el('button', { class: 'box', 'aria-label': 'Toggle item' });
    box.addEventListener('click', () => {
      item.done = !item.done;
      li.classList.toggle('done', item.done);
      queueSave();
    });

    const li = el(
      'li',
      { class: item.done ? 'done' : '' },
      box,
      input,
      el('button', {
        class: 'icon-btn small row-del',
        title: 'Remove item',
        'aria-label': 'Remove item',
        onclick: () => {
          note.checklist.splice(index, 1);
          renderChecklist();
          queueSave();
        },
      }, '✕')
    );

    list.append(li);
  });
}

function renderEditorAttachments() {
  const wrap = $('#editorAttachments');
  wrap.textContent = '';
  const note = state.editing;
  if (!note) return;

  for (const att of note.attachments || []) {
    const img = el('img', { src: `/uploads/${att.stored_name}`, alt: att.original_name });
    wrap.append(
      el(
        'div',
        { class: 'att' },
        img,
        el('button', {
          class: 'att-del',
          title: 'Remove image',
          'aria-label': 'Remove image',
          onclick: async () => {
            await api(`/attachments/${att.id}`, { method: 'DELETE' });
            note.attachments = (note.attachments || []).filter((a) => a.id !== att.id);
            renderEditorAttachments();
            await load();
          },
        }, '✕')
      )
    );
  }
}

/* ============================== autosave ============================== */

function queueSave() {
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => flushSave(), 600);
}

async function flushSave() {
  clearTimeout(state.saveTimer);
  state.saveTimer = null;
  const note = state.editing;
  if (!note) return;

  const payload = {
    title: $('#editorTitle').value,
    body: $('#editorBody').value,
    checklist: note.checklist || [],
    checklistMode: !!note.checklistMode,
    color: note.color,
    pinned: !!note.pinned,
    archived: !!note.archived,
    labels: (note.labels || []).map((l) => ({ id: l.id })),
  };

  const isBlank =
    !payload.title.trim() &&
    !payload.body.trim() &&
    !payload.checklist.length &&
    !payload.labels.length;

  // A brand-new note with nothing in it is simply discarded.
  if (state.isNew && isBlank) return;

  // Skip the round-trip when nothing actually changed.
  if (!state.isNew && note._original) {
    const o = note._original;
    const unchanged =
      o.title === payload.title &&
      o.body === payload.body &&
      o.color === payload.color &&
      o.pinned === payload.pinned &&
      o.archived === payload.archived &&
      o.checklistMode === payload.checklistMode &&
      JSON.stringify(o.checklist) === JSON.stringify(payload.checklist) &&
      JSON.stringify(o.labels) === JSON.stringify(payload.labels.map((l) => l.id));
    if (unchanged) return;
  }

  try {
    let saved;
    if (state.isNew) {
      const res = await api('/notes', { method: 'POST', body: payload });
      saved = res.note;
      state.isNew = false;
      // Adopt the server-assigned id without swapping the object identity.
      note.id = saved.id;
      toast('Note saved');
    } else {
      const res = await api(`/notes/${note.id}`, { method: 'PATCH', body: payload });
      saved = res.note;
    }

    note.version = saved.version;
    note.updated_at = saved.updated_at;
    note.title = saved.title;
    note.labels = saved.labels || note.labels;
    note.attachments = saved.attachments || note.attachments;
    note._original = snapshot(saved);

    $('#editorMeta').textContent = `Edited ${formatDate(note.updated_at)} · v${note.version}`;
    await load();
  } catch (err) {
    console.error(err);
    toast(err.message || 'Could not save note');
  }
}

function snapshot(note) {
  return {
    title: note.title || '',
    body: note.body || '',
    checklist: (note.checklist || []).map((i) => ({ id: i.id, text: i.text, done: i.done })),
    checklistMode: !!note.checklistMode,
    color: note.color,
    pinned: !!note.pinned,
    archived: !!note.archived,
    labels: (note.labels || []).map((l) => (typeof l === 'string' ? l : l.id)),
  };
}

/* ============================== live sync ============================== */

function connectEvents() {
  if (state.source) state.source.close();

  const es = new EventSource('/api/events');
  state.source = es;

  es.addEventListener('hello', () => setConn('online', 'Live sync on'));
  es.addEventListener('note-changed', () => {
    if (state.suppressSync) return;
    load();
  });
  es.addEventListener('labels-changed', () => {
    load();
  });

  es.onopen = () => setConn('online', 'Live sync on');
  es.onerror = () => setConn('offline', 'Reconnecting…');
}

function setConn(status, text) {
  const node = $('#connStatus');
  node.classList.remove('online', 'offline');
  node.classList.add(status);
  node.querySelector('.conn-text').textContent = text;
}

/* ============================== themes ============================== */

/**
 * The five available themes.
 *
 * `swatch` holds the colours used to draw the miniature preview inside the
 * picker, so the preview always matches what the theme actually looks like.
 */
const THEMES = [
  {
    id: 'cyber',
    name: 'Cyber',
    desc: 'Neon retro tech',
    swatch: { bg: '#04070f', side: '#070c17', accent: '#00f0ff', fg: '#d8f5ff', border: '#1f4a6b' },
  },
  {
    id: 'google',
    name: 'Google',
    desc: 'Clean and familiar',
    swatch: { bg: '#ffffff', side: '#f1f3f4', accent: '#f4b400', fg: '#5f6368', border: '#dadce0' },
  },
  {
    id: 'midnight',
    name: 'Midnight',
    desc: 'Deep indigo calm',
    swatch: { bg: '#0e1122', side: '#12162b', accent: '#7c6cff', fg: '#9aa0c4', border: '#333a68' },
  },
  {
    id: 'paper',
    name: 'Paper',
    desc: 'Warm retro stationery',
    swatch: { bg: '#efe4d0', side: '#e9dcc3', accent: '#b3541e', fg: '#6b5b48', border: '#c4ab84' },
  },
  {
    id: 'terminal',
    name: 'Terminal',
    desc: 'Classic CRT green',
    swatch: { bg: '#060b06', side: '#080e08', accent: '#39ff14', fg: '#74c76c', border: '#27512a' },
  },
];

const DEFAULT_THEME = 'cyber';
const THEME_KEY = 'keepnet-theme';

function isValidTheme(id) {
  return THEMES.some((t) => t.id === id);
}

/** Read the saved theme, tolerating unknown or missing values. */
function savedTheme() {
  let value = null;
  try {
    value = localStorage.getItem(THEME_KEY);
  } catch { /* private mode */ }
  return isValidTheme(value) ? value : DEFAULT_THEME;
}

function applyTheme(theme) {
  if (!isValidTheme(theme)) theme = DEFAULT_THEME;
  document.documentElement.setAttribute('data-theme', theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch { /* private mode */ }

  // Keep the mobile browser chrome in step with the theme.
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const bg = getComputedStyle(document.body).backgroundColor;
    meta.setAttribute('content', bg);
  }

  renderThemeList();
}

function renderThemeList() {
  const list = $('#themeList');
  if (!list) return;
  const current = document.documentElement.getAttribute('data-theme');
  list.textContent = '';

  for (const theme of THEMES) {
    const s = theme.swatch;
    const swatch = el(
      'span',
      {
        class: 'theme-swatch',
        style: `--sw-bg:${s.bg};--sw-side:${s.side};--sw-accent:${s.accent};--sw-fg:${s.fg};--sw-border:${s.border}`,
        'aria-hidden': 'true',
      },
      el('span', { class: 'sw-bar' }),
      el('span', { class: 'sw-accent' }),
      el('span', { class: 'sw-line l1' }),
      el('span', { class: 'sw-line l2' }),
      el('span', { class: 'sw-line l3' })
    );

    const option = el(
      'button',
      {
        class: 'theme-option' + (theme.id === current ? ' selected' : ''),
        'data-theme-id': theme.id,
        onclick: () => {
          applyTheme(theme.id);
          toast(`${theme.name} theme applied`);
        },
      },
      swatch,
      el(
        'span',
        { class: 'theme-meta' },
        el('span', { class: 'theme-name', text: theme.name }),
        el('span', { class: 'theme-desc', text: theme.desc })
      ),
      el('span', {
        class: 'theme-check',
        html: '<svg viewBox="0 0 24 24" width="18" height="18"><path d="m5 13 4 4L19 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
      })
    );

    list.append(option);
  }
}

function openThemePicker() {
  renderThemeList();
  $('#themeBackdrop').hidden = false;
  $('#themeBtn').setAttribute('aria-expanded', 'true');
  const selected = $('#themeList .theme-option.selected');
  if (selected) selected.focus();
}

function closeThemePicker() {
  $('#themeBackdrop').hidden = true;
  $('#themeBtn').setAttribute('aria-expanded', 'false');
  $('#themeBtn').focus();
}


/* ============================ interactions ============================ */

function bindEvents() {
  // Navigation
  for (const btn of $$('.nav-item[data-view]')) {
    btn.addEventListener('click', () => {
      state.view = btn.dataset.view;
      state.labelId = null;
      load();
    });
  }

  // New note
  $('#newNoteBtn').addEventListener('click', openNewNote);

  // Search
  let searchTimer;
  $('#searchInput').addEventListener('input', (ev) => {
    const value = ev.target.value;
    $('#searchClear').hidden = !value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = value.trim();
      load();
    }, 220);
  });
  $('#searchClear').addEventListener('click', () => {
    $('#searchInput').value = '';
    $('#searchClear').hidden = true;
    state.search = '';
    load();
    $('#searchInput').focus();
  });

  // Editor
  $('#closeEditorBtn').addEventListener('click', closeEditor);
  $('#editorBackdrop').addEventListener('click', (ev) => {
    if (ev.target === ev.currentTarget) closeEditor();
  });

  $('#editorTitle').addEventListener('input', () => {
    if (state.editing) state.editing.title = $('#editorTitle').value;
    queueSave();
  });
  $('#editorBody').addEventListener('input', () => {
    if (state.editing) state.editing.body = $('#editorBody').value;
    queueSave();
  });

  $('#listToggleBtn').addEventListener('click', () => {
    setListMode(!state.editing?.checklistMode);
    queueSave();
  });

  $('#pinBtn').addEventListener('click', () => {
    if (!state.editing) return;
    state.editing.pinned = !state.editing.pinned;
    $('#pinBtn').classList.toggle('active', state.editing.pinned);
    queueSave();
  });

  $('#archiveBtn').addEventListener('click', async () => {
    if (!state.editing) return;
    state.editing.archived = !state.editing.archived;
    $('#archiveBtn').classList.toggle('active', state.editing.archived);
    queueSave();
    toast(state.editing.archived ? 'Note archived' : 'Note unarchived');
  });

  $('#deleteBtn').addEventListener('click', async () => {
    if (!state.editing) return;
    const id = state.editing.id;
    if (!id) {
      closeEditor();
      return;
    }
    await api(`/notes/${id}`, { method: 'DELETE' });
    toast('Moved to trash');
    closeEditor();
    await load();
  });

  // Attachments
  $('#attachBtn').addEventListener('click', () => $('#fileInput').click());
  $('#fileInput').addEventListener('change', async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    try {
      if (!state.editing.id) {
        // Materialise the note first so the image has somewhere to live.
        await flushSave();
        if (!state.editing || !state.editing.id) {
          toast('Add some text before attaching an image');
          return;
        }
      }
      const form = new FormData();
      form.append('file', file);
      const res = await api(`/notes/${state.editing.id}/attachments`, {
        method: 'POST',
        body: form,
      });
      state.editing.attachments = [...(state.editing.attachments || []), res.attachment];
      renderEditorAttachments();
      await load();
      toast('Image attached');
    } catch (err) {
      toast(err.message || 'Upload failed');
    }
  });

  // Labels
  $('#newLabelBtn').addEventListener('click', () => {
    $('#labelNameInput').value = '';
    $('#labelSwatches').dataset.selected = 'blue';
    buildSwatches($('#labelSwatches'), LABEL_COLORS, 'blue', (color) => {
      $('#labelSwatches').dataset.selected = color;
    });
    $('#labelBackdrop').hidden = false;
    setTimeout(() => $('#labelNameInput').focus(), 50);
  });

  $('#labelCancel').addEventListener('click', () => { $('#labelBackdrop').hidden = true; });
  $('#labelBackdrop').addEventListener('click', (ev) => {
    if (ev.target === ev.currentTarget) $('#labelBackdrop').hidden = true;
  });

  $('#labelSave').addEventListener('click', async () => {
    const name = $('#labelNameInput').value.trim();
    if (!name) {
      toast('Give the label a name');
      return;
    }
    const color = $('#labelSwatches').dataset.selected || 'blue';
    try {
      await api('/labels', { method: 'POST', body: { name, color } });
      $('#labelBackdrop').hidden = true;
      toast('Label created');
      await load();
    } catch (err) {
      toast(err.message || 'Could not create label');
    }
  });

  $('#labelNameInput').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      $('#labelSave').click();
    }
  });

  // Theme picker
  $('#themeBtn').addEventListener('click', openThemePicker);
  $('#themeClose').addEventListener('click', closeThemePicker);
  $('#themeBackdrop').addEventListener('click', (ev) => {
    if (ev.target === ev.currentTarget) closeThemePicker();
  });

  // Mobile drawer
  const openSidebar = () => {
    $('#sidebar').classList.add('open');
    $('#scrim').classList.add('show');
  };
  const closeSidebar = () => {
    $('#sidebar').classList.remove('open');
    $('#scrim').classList.remove('show');
  };
  $('#menuBtn').addEventListener('click', openSidebar);
  $('#sidebarClose').addEventListener('click', closeSidebar);
  $('#scrim').addEventListener('click', closeSidebar);
  document.addEventListener('click', (ev) => {
    if (ev.target.closest('.nav-item[data-view]') || ev.target.closest('#labelList .nav-item')) {
      closeSidebar();
    }
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (ev) => {
    const typing = /^(INPUT|TEXTAREA)$/.test(ev.target.tagName);

    if (ev.key === 'Escape') {
      if (!$('#themeBackdrop').hidden) { closeThemePicker(); return; }
      if (!$('#labelBackdrop').hidden) { $('#labelBackdrop').hidden = true; return; }
      if (!$('#editorBackdrop').hidden) { closeEditor(); return; }
      if (typing) ev.target.blur();
      return;
    }

    if (typing) {
      // Ctrl/Cmd + Enter saves immediately instead of waiting for the
      // autosave debounce.
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        flushSave();
      }
      return;
    }

    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      $('#searchInput').focus();
      $('#searchInput').select();
      return;
    }

    if (ev.key === 'n' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      ev.preventDefault();
      openNewNote();
      return;
    }

    if (ev.key === '/' ) {
      ev.preventDefault();
      $('#searchInput').focus();
    }
  });

  // Warn before losing unsaved edits.
  window.addEventListener('beforeunload', (ev) => {
    if (state.saveTimer) {
      ev.preventDefault();
      ev.returnValue = '';
    }
  });
}

/* =============================== boot =============================== */

function boot() {
  applyTheme(savedTheme());

  bindEvents();
  load();
  connectEvents();

  // Keep relative timestamps fresh.
  setInterval(() => {
    if ($('#editorBackdrop').hidden) renderGrid();
  }, 60000);
}

boot();
