# Aerarium

A self-hosted personal finance tracker. Track transactions, define periods, build a custom dashboard, and set monthly budgets — all on your own machine or VPS. No cloud, no accounts, no telemetry. Your data lives in a single JSON file.

---

## Features

- **Transactions** — add income and expenses with labels, amounts, date, and multiple categories. Label autocomplete and category suggestions based on your history.
- **Period calendar** — drag to create named, color-coded time periods (payslip cycles, trips, projects…), or tap a day on a phone, or use the arrow keys and Enter. Period label autocomplete from past entries.
- **Period reports** — open a period from the calendar to see what it cost, per day and by category, compared with the previous period of the same name, with its budgets and largest expenses.
- **Accounts** — track the balance of each bank account, savings account or wallet from an opening balance. Money moved between your accounts is a transfer: it changes balances but never counts as income or spending. Any transaction can be turned into a transfer, a selection can be moved to an account in one go, and a bank CSV import goes into the account you pick.
- **Custom dashboard** — drag-and-resize cards. Available card types:
  - **Total** — sum of income or expenses with trend vs previous month
  - **Top Categories** — biggest categories as a bar or pie chart
  - **Daily Breakdown** — cumulative net flow per day
  - **Avg Daily per Period** — average daily spend per period, merged by name
  - **Budget vs Actual** — compare budgets (after any overspending carried in) against real spend
  - **Account Balances** — each account's balance at the end of the month, or the total over a year
  - **Top Category per Period** — per-day average per category, one tab per period
  - **Category Breakdown** — transaction totals by label within each category, one tab per category
- **Budgets** — spending caps per category, for each month or for each period with a given name. Optionally, overspending is taken off the next month's (or period's) budget; unspent budget never carries over.
- **Works on a phone, installable** — the layout adapts to small screens, and the app can be installed to the home screen (it opens offline to the lock screen; your data is never stored in the browser's cache). A home-screen shortcut opens "Add a transaction" directly.
- **Password protection** — single master password via environment variable, session cookie with 24h TTL. Repeated wrong passwords lock the client IP out for increasing periods (1 minute, doubling up to 1 hour).
- **Recurring transactions** — rent, salary, subscriptions: every N weeks, months or years, with an optional end date. Each occurrence is added as a normal transaction on its date (you can edit or delete it like any other), and the bank CSV import flags it as a duplicate when the same payment arrives. Rules can be paused, edited (future occurrences only) or stopped from the Recurring page, or created by choosing "Repeats" when adding a transaction.
- **Bank CSV import** — upload your bank's CSV export from the Transactions page. Each merchant is matched to your existing labels and categories (or the bank's own category as a fallback), likely duplicates of manual entries are unchecked, and internal transfers are skipped. Your corrections are saved as rules, so the next import is classified automatically and re-importing the same file adds nothing.
- **Import / Export** — full data backup and restore as JSON from the Settings page. A file is checked record by record before anything is replaced, and you see what will change first.
- **Automatic backups** — a copy of your data before the first change of each day (last 30 kept) and before every restore, listed and restorable from Settings.

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite |
| Styling | Tailwind CSS, Radix UI primitives |
| Charts | Recharts |
| Backend | Express (Node.js), TypeScript |
| Data | Single `data/aerarium.json` file, written atomically, validated with zod |
| Auth | `HttpOnly` session cookie, in-memory store |

---

## Docker (recommended for self-hosting)

### Prerequisites

- Docker
- Docker Compose v2

### Run

```bash
git clone https://github.com/LeoBessin/aerarium.git
cd aerarium
cp .env.example .env   # then set AERARIUM_PASSWORD
docker compose up -d
```

The app is available at [http://localhost:3001](http://localhost:3001). The port is bound to `127.0.0.1` only: to use it from another machine, put a reverse proxy with HTTPS in front (see [Nginx reverse proxy](#4-nginx-reverse-proxy)), or remove `127.0.0.1:` from `docker-compose.yml` to expose it on your network over plain HTTP.

The container runs as the unprivileged `node` user. Volumes created by earlier versions (which ran as root) are taken over automatically on start.

Data is persisted in a named Docker volume (`aerarium-data`), with automatic backups in its `backups/` folder. To back up, use the **Export** button in Settings, or:

```bash
docker run --rm -v aerarium_aerarium-data:/data -v $(pwd):/out alpine \
  cp /data/aerarium.json /out/aerarium-backup.json
```

To update to the latest version:

```bash
git pull
docker compose up -d --build
```

---

## Getting started (local dev)

### Prerequisites

- Node.js 20+
- npm 9+

### Installation

```bash
git clone https://github.com/LeoBessin/aerarium.git
cd aerarium
npm install
```

### Configuration

```bash
cp .env.example .env
```

Edit `.env` and set your password:

```env
AERARIUM_PASSWORD=yourpassword
```

### Run

```bash
npm run dev
```

- Frontend: [http://localhost:5173](http://localhost:5173)
- API: [http://localhost:3001](http://localhost:3001)

### Tests

```bash
npm test           # run once
npm run test:watch
npm run typecheck  # client, server and tests
```

The tests cover the dashboard card calculations (`src/lib/metrics.ts`), bank CSV parsing and duplicate detection (`src/lib/bankImport.ts`), the validation schemas, and the API itself: login lockout, validation, damaged data files, backups and restore. The API tests run against a temporary data file, never `data/aerarium.json`.

---

## Deployment (VPS)

### 1. Build

```bash
npm ci
npm run build
```

This builds the frontend to `dist/` and compiles the server to `dist-server/`. The server serves the frontend itself.

### 2. Run

```bash
AERARIUM_PASSWORD=yourpassword HOST=127.0.0.1 npm start
```

`HOST=127.0.0.1` keeps the plain-HTTP port off the network; nginx (below) reaches it locally.

### 3. systemd unit

Create `/etc/systemd/system/aerarium.service`:

```ini
[Unit]
Description=Aerarium
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/aerarium
ExecStart=/usr/bin/node dist-server/server/src/index.js
Restart=on-failure
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
EnvironmentFile=/opt/aerarium/.env
User=aerarium

[Install]
WantedBy=multi-user.target
```

The service runs as its own unprivileged user, which needs to own the data folder:

```bash
sudo useradd --system --home /opt/aerarium --shell /usr/sbin/nologin aerarium
sudo mkdir -p /opt/aerarium/data && sudo chown -R aerarium: /opt/aerarium/data
sudo systemctl enable --now aerarium
```

### 4. Nginx reverse proxy

```nginx
server {
    listen 80;
    server_name aerarium.yourdomain.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    server_name aerarium.yourdomain.com;

    ssl_certificate     /etc/letsencrypt/live/aerarium.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/aerarium.yourdomain.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

`X-Forwarded-For` lets the login lockout see each visitor's own address (otherwise every visitor shares nginx's address, and one person guessing passwords locks everyone out). `X-Forwarded-Proto` marks the session cookie `Secure` when the site is served over HTTPS. These headers are only trusted from loopback and private networks; see `TRUST_PROXY` below.

---

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `AERARIUM_PASSWORD` | Yes | Master password for the lock screen. The server refuses to start without it. |
| `PORT` | No | Port the server listens on. Defaults to `3001`. |
| `TZ` | No | Your time zone, e.g. `Europe/Paris`. Recurring transactions are created on the server's date, and Docker containers run in UTC otherwise, so they'd appear an hour or two late. |
| `HOST` | No | Interface to listen on. Defaults to `0.0.0.0` (needed in Docker). Use `127.0.0.1` on a bare host behind a reverse proxy. |
| `AERARIUM_DATA_FILE` | No | Data file, relative to the project folder or absolute. Defaults to `data/aerarium.json`. Backups go in a `backups/` folder next to it. |
| `TRUST_PROXY` | No | Proxies allowed to set `X-Forwarded-For`/`-Proto` ([Express "trust proxy"](https://expressjs.com/en/guide/behind-proxies.html) syntax). Defaults to `loopback, linklocal, uniquelocal`: nginx on the same host or in front of Docker. |
| `CORS_ORIGIN` | No | Enables CORS for this origin. Off by default: the dev server proxies `/api`, so both dev and production are same-origin. |

---

## Data

All data is stored in `data/aerarium.json`. This file is created automatically on first run and is excluded from version control via `.gitignore`. Every save writes a temporary file and renames it over the old one, so a crash or a full disk never leaves a half-written file.

If the file can't be read (invalid JSON, wrong structure), the server refuses to read or change it rather than starting from empty data, and the app says so. Restore a backup from **Settings → Backups**, or fix the file by hand.

**Automatic backups** are kept in `data/backups/`: one copy before the first change of each day (the last 30) and one before every restore (the last 10). Settings lists them, with download and restore buttons.

**To back up your data** elsewhere, copy `data/aerarium.json` (or the `backups/` folder) somewhere safe, or use the **Export** button in Settings.

**To restore**, use the **Import** button in Settings and select a previously exported file. The file is checked first; you then see how many records it holds compared with now, and confirm. Your current data is saved under Backups before being replaced.

---

## Contributing

Contributions are welcome. To get started:

1. Fork the repository
2. Create a feature branch: `git checkout -b my-feature`
3. Commit your changes: `git commit -m 'add my feature'`
4. Push and open a pull request

For larger changes, open an issue first to discuss what you'd like to change.

There is no CLA. No bureaucracy.

---

## License

[MIT](./LICENSE) — © 2025 Léo Bessin
