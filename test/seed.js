'use strict';
/** Seed the database with representative sample notes for visual review. */
const BASE = process.env.BASE || 'http://localhost:3000';

async function post(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

async function patch(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

async function main() {
  const labels = await (await fetch(`${BASE}/api/labels`)).json();
  const byName = Object.fromEntries(labels.labels.map((l) => [l.name, l.id]));

  const ideas = await post('/api/notes', {
    title: 'Project ideas',
    body: 'A running list of things worth building.\n\n- **LAN notes app** — mostly done now\n- Recipe manager that links to grocery lists\n- A dashboard for the home server uptime\n\n> The best tool is the one you actually use every day.',
    color: 'blue',
    labels: byName.Work ? [{ id: byName.Work }] : [],
  });

  const shopping = await post('/api/notes', {
    title: 'Shopping list',
    checklistMode: true,
    checklist: [
      { id: 's1', text: 'Oat milk', done: false },
      { id: 's2', text: 'Sourdough starter', done: false },
      { id: 's3', text: 'Dark roast coffee', done: true },
      { id: 's4', text: 'Tomatoes', done: false },
      { id: 's5', text: 'Olive oil', done: true },
    ],
    color: 'green',
  });

  const meeting = await post('/api/notes', {
    title: 'Standup notes — Thursday',
    body: '### Blockers\n\n1. Waiting on network cable for the office\n2. **Server migration** pushed to next week\n3. New laptop still needs the VPN profile\n\nFollow up with Dana about the firewall rules.',
    color: 'yellow',
    labels: byName.Urgent ? [{ id: byName.Urgent }] : [],
  });

  const quick = await post('/api/notes', {
    body: 'Remember to call the dentist back about the appointment on Friday.',
    color: 'default',
  });

  const retro = await post('/api/notes', {
    title: 'Retro notes',
    body: 'What went well:\n- Shipped the release two days early\n- Fewer bugs than last quarter\n\nWhat to improve:\n- Too many meetings\n- Documentation kept slipping',
    color: 'purple',
  });

  const pinned = await post('/api/notes', {
    title: '⚡ Server details',
    body: 'The Keep.Cyper server runs on the home LAN.\n\n**Address:** `http://192.168.50.72:3000`\n\nStart it with `npm start` from the project directory.',
    color: 'orange',
  });
  await patch(`/api/notes/${pinned.note.id}`, { pinned: true });

  const archived = await post('/api/notes', {
    title: 'Old wifi password',
    body: 'The old router password is in the filing cabinet.',
    color: 'gray',
  });
  await patch(`/api/notes/${archived.note.id}`, { archived: true });

  console.log('seeded 6 notes');
  console.log('  -', ideas.note.title);
  console.log('  -', shopping.note.title);
  console.log('  -', meeting.note.title);
  console.log('  -', quick.note.title);
  console.log('  -', retro.note.title);
  console.log('  -', pinned.note.title);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
