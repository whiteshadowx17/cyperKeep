# Keep.Cyper

A self-hosted Google Keep clone that runs on your own machine and is reachable
from **any device on your local network** through your server's IP address.

No cloud, no accounts, no external services. Notes live in a local SQLite
database on the machine running the server.

```
┌──────────────┐   ┌──────────────┐   ┌──────────────┐
│  Laptop      │   │  Phone       │   │  Tablet      │
│  192.168.50.x│   │  192.168.50.x│   │  192.168.50.x│
└──────┬───────┘   └──────┬───────┘   └──────┬───────┘
       │                  │                  │
       └──────────────────┼──────────────────┘
                          │  http://192.168.50.72:3000
                    ┌─────▼──────┐
                    │   Keep.Cyper  │  Node.js + SQLite
                    │   server   │  0.0.0.0:3000
                    └────────────┘
```

---

## Quick start

```bash
npm install
npm start
```

On startup the server prints the URLs other devices should use:

```
  Keep.Cyper — self-hosted notes
  ------------------------
  Local:    http://localhost:3000
  Network:  http://192.168.50.72:3000   (Ethernet)

  Share the Network URL with any device on the same Wi-Fi/LAN.
```

Open the **Network** URL on your phone, tablet, or second laptop and you are
in. The database is created automatically at `data/keepnet.db`.

### Windows

Double-click **`start.bat`** — it installs dependencies on first run, starts
the server, and opens your browser.

To let other devices on your network connect, run **`allow-firewall.ps1`**
once. It asks for administrator permission, adds a single inbound rule for
the port, and prints the addresses to share. (Windows will prompt for
elevation — that prompt is the point; the rule can only be added by an
administrator.)

---

## Features

| | |
|---|---|
| **Notes** | Title + body, saved automatically as you type |
| **Markdown** | `**bold**`, `*italic*`, `~~strike~~`, `# headings`, lists, `code`, blockquotes, links |
| **Checklists** | Toggle a note between prose and a checklist; conversion is lossless in both directions |
| **Colours** | Ten card colours, plus five full app themes |
| **Themes** | Five selectable themes — see below |
| **Labels** | Colour-coded labels with per-label note counts and filtering |
| **Search** | Full-text (FTS5) across titles, bodies, and checklist items |
| **Pin / Archive / Trash** | Pinned notes sort first; archive and trash are separate views; trash is restorable |
| **Images** | Attach images to any note (drag-free picker, rendered on the card) |
| **Live sync** | A note created on one device appears on the others within a second, via Server-Sent Events |
| **Responsive** | Sidebar becomes a drawer on phones; layout adapts to tablets |
| **Offline-safe** | The server is the single source of truth; no external calls are made |

### Themes

Five themes ship with the app. Pick one from the palette button at the bottom
of the sidebar — the choice is saved per device and survives a reload.

| Theme | Look |
|---|---|
| **Cyber** | Neon cyan-on-black retro tech: glowing cards, a faint grid backdrop, CRT scanlines, monospace type, sharp corners. **This is the default.** |
| **Google** | The classic light look — white surfaces, soft shadows, rounded corners. |
| **Midnight** | Deep indigo dark theme with violet accents and softer, larger radii. |
| **Paper** | Warm cream stationery with a serif face, burnt-orange accents, and squared-off corners. |
| **Terminal** | CRT green on near-black, monospace throughout, hard 0px corners. |

Every theme defines the same set of colour variables, so all components adapt
automatically. Text contrast was audited against WCAG AA across all five
(100 checks, all passing) — see `node test/contrast.test.js`.

```bash
node test/contrast.test.js
```

### Keyboard shortcuts

| Key | Action |
|---|---|
| `N` | New note |
| `/` or `Ctrl/Cmd + K` | Focus search |
| `Esc` | Close the editor / dialog |
| `Ctrl/Cmd + Enter` | Force a save immediately |

---

## LAN access

The server binds to `0.0.0.0`, so it answers on every interface.

### 1. Find the address

The startup banner lists every non-internal IPv4 address. You can also print
them at any time:

```bash
node server.js --print-addresses
```

### 2. Allow the port through the firewall

**Windows:** run `allow-firewall.ps1` (right-click → *Run with PowerShell*, or
`powershell -ExecutionPolicy Bypass -File .\allow-firewall.ps1`). It
self-elevates and adds a rule scoped to the Private/Domain profiles, so
Keep.Cyper is not exposed on public Wi-Fi.

Or manually, in an **Administrator** PowerShell:

```powershell
New-NetFirewallRule -DisplayName "KeepNet" -Direction Inbound `
  -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private,Domain
```

**Linux (ufw):**

```bash
sudo ufw allow 3000/tcp
```

### 3. Confirm it works from another device

```bash
# from the other device
curl http://192.168.50.72:3000/api/stats
```

If that returns JSON, the other device can reach the server and the browser
will work too.

> **Note:** a device on a different subnet or a different Wi-Fi network needs
> a route to your LAN address. Guest Wi-Fi networks often isolate clients
> from each other — use the same network for all devices.

---

## Configuration

All settings are optional environment variables.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | TCP port to listen on |
| `HOST` | `0.0.0.0` | Bind address. Use `127.0.0.1` to restrict to this machine only |
| `KEEPNET_DATA_DIR` | `./data` | Where the database and uploads are stored |
| `KEEPNET_PASSWORD` | *(unset)* | Enables a shared password for the whole app |
| `KEEPNET_USER` | `keepnet` | Username used with `KEEPNET_PASSWORD` |

Examples:

```bash
PORT=8080 npm start                       # different port
HOST=127.0.0.1 npm start                  # localhost only
KEEPNET_DATA_DIR=/mnt/nas/keepnet npm start   # store data on a network share
```

### Authentication

Authentication is **off by default**, which is what you want on a trusted LAN.
Turn it on with a shared password:

```bash
KEEPNET_PASSWORD='your-password' npm start
# or with a custom username
KEEPNET_USER=admin KEEPNET_PASSWORD='your-password' npm start
```

The browser shows its standard sign-in dialog; there is no custom login UI and
the live-sync stream keeps working. Failed attempts are rate-limited — ten
wrong passwords locks that client out for five minutes. Passwords are compared
in constant time.

> **Set this before exposing the app to the internet.** On a VPS, an
> unauthenticated Keep.Cyper means anyone who finds the URL can read and delete
> your notes.

### Run as a background service (Windows)

`start.bat` runs it in the foreground. To have it start with Windows, use
Task Scheduler, or install [pm2](https://pm2.keymetrics.io/):

```bash
npm install -g pm2
pm2 start server.js --name keepnet
pm2 save
pm2 startup
```

### Run as a systemd service (Linux)

`run.sh` is a production wrapper that sets sensible defaults and installs
dependencies on first boot. Point systemd at it:

```ini
ExecStart=/opt/keepnet/run.sh
```

### Run as a systemd service (Linux)

Create `/etc/systemd/system/keepnet.service`:

```ini
[Unit]
Description=Keep.Cyper self-hosted notes
After=network.target

[Service]
Type=simple
User=YOUR_USER
WorkingDirectory=/path/to/llama-max-2
ExecStart=/usr/bin/node server.js
Environment=PORT=3000
Restart=always

[Install]
WantedBy=multi-user.target
```

Then:

```bash
sudo systemctl enable --now keepnet
sudo systemctl status keepnet
```

---

## Project layout

```
llama-max-2/
├── server.js              # HTTP server, static hosting, startup banner
├── src/
│   ├── db.js              # SQLite schema, queries, migrations
│   ├── routes.js          # REST API + SSE stream
│   ├── events.js          # live-sync fan-out to connected devices
│   ├── auth.js            # optional shared-password protection
│   └── markdown.js        # safe markdown rendering and title derivation
├── public/
│   ├── index.html         # app shell
│   ├── styles.css         # themes and responsive layout
│   └── app.js             # client (vanilla JS, no build step)
├── test/
│   ├── api.test.js        # 49 API integration tests
│   ├── auth.test.js       # 16 authentication and rate-limit tests
│   ├── contrast.test.js   # 100 WCAG contrast checks across the five themes
│   ├── upload.test.js     # attachment upload tests
│   └── seed.js            # sample content for visual review
├── start.bat              # Windows launcher
├── start.sh               # macOS / Linux launcher
├── run.sh                 # production launcher (VPS / systemd)
├── allow-firewall.ps1     # one-time Windows firewall rule
└── data/                  # created at runtime
    ├── keepnet.db         # SQLite database
    └── uploads/           # attached images
```

There is no build step and no bundler — the browser loads `app.js` directly.
Edit a file, save, and reload.

### Adding a sixth theme

Themes are pure CSS. Add a block in `public/styles.css` and an entry to the
`THEMES` array in `public/app.js`:

```css
html[data-theme="sunset"] {
  --bg: #1a1020;
  --surface: #241528;
  /* ...the remaining variables... */
}
```

```js
{
  id: 'sunset',
  name: 'Sunset',
  desc: 'Warm dusk',
  swatch: { bg: '#1a1020', side: '#241528', accent: '#ff7b54', fg: '#f0d4e0', border: '#43284a' },
}
```

A theme must define every variable in the `:root` block — the variables are
the contract between a theme and the components. `--accent` is used as a
surface colour, while `--accent-strong` is the variant to use when the accent
renders as *text* (it is darker, to stay legible on the background).
`node test/contrast.test.js` will tell you if a new palette falls short.

---

## Testing

With the server running:

```bash
node test/api.test.js
```

```
  49 passed, 0 failed
```

The suite covers CRUD, soft delete and restore, permanent delete, archiving,
labels, search (including FTS operator injection attempts), XSS escaping,
input validation, and the live-sync SSE stream.

Authentication is tested separately — it starts its own instance with a
password set:

```bash
node test/auth.test.js
```

```
  16 passed, 0 failed
```

Theme contrast is audited separately:

```bash
node test/contrast.test.js
```

```
  100/100 checks passed
```

To load sample notes for a visual check:

```bash
node test/seed.js
```

---

## API

All endpoints return JSON.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/notes?view=notes\|archive\|trash&search=&label=` | List notes |
| `GET` | `/api/notes/:id` | Fetch one note |
| `POST` | `/api/notes` | Create a note |
| `PATCH` | `/api/notes/:id` | Update a note |
| `DELETE` | `/api/notes/:id` | Move a note to the trash |
| `POST` | `/api/notes/:id/restore` | Restore from the trash |
| `DELETE` | `/api/notes/:id/permanent` | Erase permanently |
| `GET` | `/api/labels` | List labels |
| `POST` | `/api/labels` | Create a label |
| `DELETE` | `/api/labels/:id` | Delete a label |
| `POST` | `/api/notes/:id/attachments` | Attach an image (multipart) |
| `DELETE` | `/api/attachments/:id` | Remove an attachment |
| `GET` | `/api/events` | Server-Sent Events stream for live sync |
| `GET` | `/api/stats` | Note counts and the revision counter |

---

## Deploying to a VPS

The app is a single Node process with a file-backed database, so a VPS
deployment is straightforward. The key difference from the LAN setup is that
the app will be reachable from the whole internet — **set a password** and
put it behind a reverse proxy that terminates TLS.

### 1. Install and build

```bash
git clone <your-repo-url> /opt/keepnet
cd /opt/keepnet
npm ci --omit=dev
```

### 2. Create a service user and data directory

```bash
sudo useradd --system --home /opt/keepnet --shell /usr/sbin/nologin keepnet
sudo mkdir -p /var/lib/keepnet
sudo chown -R keepnet:keepnet /var/lib/keepnet /opt/keepnet
```

### 3. systemd unit

Create `/etc/systemd/system/keepnet.service`:

```ini
[Unit]
Description=Keep.Cyper self-hosted notes
After=network.target

[Service]
Type=simple
User=keepnet
WorkingDirectory=/opt/keepnet
ExecStart=/usr/bin/node server.js
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=HOST=127.0.0.1
Environment=KEEPNET_DATA_DIR=/var/lib/keepnet
Environment=KEEPNET_PASSWORD=change-me-to-something-long
EnvironmentFile=-/etc/keepnet.env
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/keepnet

[Install]
WantedBy=multi-user.target
```

Binding to `127.0.0.1` here means only the reverse proxy can reach the app —
the port is never exposed directly.

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now keepnet
sudo systemctl status keepnet
sudo journalctl -u keepnet -f
```

### 4. Reverse proxy with HTTPS

Nginx:

```nginx
server {
    listen 80;
    server_name notes.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name notes.example.com;

    ssl_certificate     /etc/letsencrypt/live/notes.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/notes.example.com/privkey.pem;

    client_max_body_size 30m;   # must allow image uploads

    # Server-Sent Events for live sync: buffering would break it.
    location /api/events {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Connection '';
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 1h;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Then get a certificate:

```bash
sudo apt install certbot python3-certbot-nginx
sudo certbot --nginx -d notes.example.com
```

> **The `proxy_buffering off` on `/api/events` is required.** Nginx buffers
> proxied responses by default, which delays live-sync pushes until the
> buffer fills. The app still works without it, but updates stop appearing
> instantly on other devices.

### 5. Firewall

Open only 80 and 443. The app's own port stays internal:

```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

### 6. Backups

Everything lives in `KEEPNET_DATA_DIR`. A cron job that copies the database
and uploads is enough:

```bash
sudo crontab -e
# daily at 03:17
17 3 * * * sudo tar czf /var/backups/keepnet-$(date +\%F).tar.gz -C /var/lib keepnet
```

Restore with:

```bash
sudo tar xzf /var/backups/keepnet-2026-10-20.tar.gz -C /var/lib
sudo systemctl restart keepnet
```

### Deploying with Docker

```dockerfile
FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV PORT=3000 KEEPNET_DATA_DIR=/data
VOLUME /data
EXPOSE 3000
CMD ["node", "server.js"]
```

```bash
docker build -t keepnet .
docker run -d --name keepnet \
  -p 127.0.0.1:3000:3000 \
  -v /srv/keepnet:/data \
  -e KEEPNET_PASSWORD='change-me' \
  --restart unless-stopped \
  keepnet
```

---

## Notes on security

The app is built for a **trusted home or office LAN**, where no sign-in is
wanted:

- Note bodies are markdown-rendered server-side with HTML escaped first, so a
  note can never inject script into another device's browser.
- Attachments are restricted to raster image types (SVG is rejected, since it
  can carry script) and are served with `nosniff` and a sandboxing CSP.
- Titles and labels are rendered with `textContent`, never as HTML.
- Uploads are stored under generated UUID filenames; original names are kept
  only as metadata.
- The database and uploads live in `data/` — keep that directory private.

**Authentication is off by default.** Anyone who can reach the port can read
and write your notes. On a LAN that is the intended behaviour. If the app is
reachable from the internet — a VPS, or a port forwarded from your router —
turn on the shared password:

```bash
KEEPNET_PASSWORD='a-long-password' npm start
```

For a public deployment, also terminate TLS at a reverse proxy and keep the
app bound to `127.0.0.1`. See [Deploying to a VPS](#deploying-to-a-vps).

---

## Troubleshooting

**Other devices cannot connect**

1. Confirm the server is listening on `0.0.0.0`, not `127.0.0.1`.
2. Open the firewall rule for the port (see [LAN access](#lan-access)).
3. Check that both devices are on the same subnet — `ipconfig` on Windows,
   `ip addr` on Linux.
4. Guest Wi-Fi usually blocks client-to-client traffic. Use a normal network.

**The page loads but is empty**

Check the browser console. The server log prints any API error. `GET
/api/stats` should return JSON.

**Port already in use**

```
Port 3000 is already in use.
Start on another port with:  set PORT=3001 && npm start
```

**Changes are not appearing on other devices**

Look at the "Live sync" indicator in the sidebar. If it says "Reconnecting…",
the Server-Sent Events connection dropped — it reconnects automatically every
3 seconds. A proxy or firewall that buffers responses will break SSE; the app
still works, but each device must refresh manually.

**Reset everything**

Delete `data/keepnet.db` and `data/uploads/`, then restart. The schema is
recreated automatically.
