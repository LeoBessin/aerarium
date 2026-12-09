# Aerarium

A self-hosted personal finance tracker. Track transactions, define periods, build a custom dashboard, and set monthly budgets — all on your own machine or VPS. No cloud, no telemetry. Several people can use one install, each with their own sign-in and their own finances, kept in their own JSON file.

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
- **Works on a phone, installable** — the layout adapts to small screens, and the app can be installed to the home screen (it opens offline to the sign-in screen; your data is never stored in the browser's cache). A home-screen shortcut opens "Add a transaction" directly.
- **Users and sign-in** — each person signs in with a username, a password and a code from an authenticator app (two-factor authentication is required for everyone). Each user's transactions, accounts, budgets, backups and settings are separate: nobody sees anyone else's, admins included. There's no sign-up page: an admin creates users from Settings. Sessions survive server restarts. See [Users and sign-in](#users-and-sign-in).
- **Recurring transactions** — rent, salary, subscriptions: every N weeks, months or years, with an optional end date. Each occurrence is added as a normal transaction on its date (you can edit or delete it like any other), and the bank CSV import flags it as a duplicate when the same payment arrives. Rules can be paused, edited (future occurrences only) or stopped from the Recurring page, or created by choosing "Repeats" when adding a transaction.
- **Bank CSV import** — upload your bank's CSV export from the Transactions page. Each merchant is matched to your existing labels and categories (or the bank's own category as a fallback), likely duplicates of manual entries are unchecked, and internal transfers are skipped. Your corrections are saved as rules, so the next import is classified automatically and re-importing the same file adds nothing.
- **Import / Export** — backup and restore of your own data as JSON from the Settings page. A file is checked record by record before anything is replaced, and you see what will change first.
- **Automatic backups** — a copy of your data before the first change of each day (last 30 kept) and before every restore, listed and restorable from Settings.

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite |
| Styling | Tailwind CSS, Radix UI primitives |
| Charts | Recharts |
| Backend | Express (Node.js), TypeScript |
| Data | One `aerarium.json` file per user, written atomically, validated with zod |
| Auth | scrypt password hashes, TOTP (RFC 6238), `HttpOnly` session cookie; Node's `crypto` only |

---

## Docker (recommended for self-hosting)

### Prerequisites

- Docker
- Docker Compose v2

### Run

```bash
git clone https://github.com/LeoBessin/aerarium.git
cd aerarium
cp .env.example .env   # then set AERARIUM_PASSWORD (first admin's password)
docker compose up -d
```

The app is available at [http://localhost:3001](http://localhost:3001). The port is bound to `127.0.0.1` only: to use it from another machine, put a reverse proxy with HTTPS in front (see [Nginx reverse proxy](#4-nginx-reverse-proxy)), or remove `127.0.0.1:` from `docker-compose.yml` to expose it on your network over plain HTTP.

The container runs as the unprivileged `node` user. Volumes created by earlier versions (which ran as root) are taken over automatically on start.

Then open the app and sign in as `admin` (or `AERARIUM_ADMIN_USERNAME`) with that password; you'll set up two-factor authentication right away.

Data is persisted in a named Docker volume (`aerarium-data`), mounted at `/app/data`: the user list, sessions, and one folder per user with their data and automatic backups (see [Data](#data)). To back up, use the **Export** button in Settings (your own data), or copy the whole volume (everyone's, sign-ins included):

```bash
docker run --rm -v aerarium_aerarium-data:/data -v $(pwd):/out alpine \
  tar czf /out/aerarium-data.tar.gz -C /data .
```

To update to the latest version:

```bash
git pull
docker compose up -d --build
```

Coming from a version without user accounts? See [Upgrading to user accounts](#upgrading-to-user-accounts).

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

Edit `.env` and set the first admin's password:

```env
AERARIUM_PASSWORD=yourpassword
```

It's only used on the first start, to create the admin. After that it can be removed.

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

The tests cover the dashboard card calculations (`src/lib/metrics.ts`), bank CSV parsing and duplicate detection (`src/lib/bankImport.ts`), the validation schemas, and the API itself: sign-in and TOTP, lockouts, sessions, data isolation between users, admin routes, the migration from a single-user install, validation, damaged data files, backups and restore. The API tests run against temporary folders, never `data/`.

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
AERARIUM_PASSWORD=yourpassword HOST=127.0.0.1 npm start   # the password only matters on the first start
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

`X-Forwarded-For` lets the sign-in lockout see each visitor's own address (otherwise every visitor shares nginx's address, and one person guessing passwords locks everyone out). `X-Forwarded-Proto` marks the session cookie `Secure` when the site is served over HTTPS. These headers are only trusted from loopback and private networks; see `TRUST_PROXY` below.

---

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `AERARIUM_PASSWORD` | First start only | Password of the first admin, created on the first start (when there's no `data/users.json` yet). The server refuses to start without it then. Ignored afterwards: change passwords in Settings → Profile. |
| `AERARIUM_ADMIN_USERNAME` | No | Username of that first admin. Defaults to `admin`. |
| `PORT` | No | Port the server listens on. Defaults to `3001`. |
| `TZ` | No | Your time zone, e.g. `Europe/Paris`. Recurring transactions are created on the server's date, and Docker containers run in UTC otherwise, so they'd appear an hour or two late. |
| `HOST` | No | Interface to listen on. Defaults to `0.0.0.0` (needed in Docker). Use `127.0.0.1` on a bare host behind a reverse proxy. |
| `AERARIUM_DATA_DIR` | No | Data folder, relative to the project folder or absolute. Defaults to `data`. |
| `AERARIUM_DATA_FILE` | No | Deprecated. The single data file of versions before user accounts; if set (and `AERARIUM_DATA_DIR` isn't), the data folder is the one it's in, and the first start moves it to the admin. |
| `TRUST_PROXY` | No | Proxies allowed to set `X-Forwarded-For`/`-Proto` ([Express "trust proxy"](https://expressjs.com/en/guide/behind-proxies.html) syntax). Defaults to `loopback, linklocal, uniquelocal`: nginx on the same host or in front of Docker. |
| `CORS_ORIGIN` | No | Enables CORS for this origin. Off by default: the dev server proxies `/api`, so both dev and production are same-origin. |

---

## Users and sign-in

**Signing in** takes a username, a password, and a 6-digit code from an authenticator app (Aegis, 2FAS, Google Authenticator, 1Password, Bitwarden…). Two-factor authentication is required for everyone: the first time someone signs in, they scan a QR code and get 10 single-use recovery codes, for when their phone is lost.

**Users** are created by an admin in **Settings → Users**, with a temporary password: the new user chooses their own password and sets up their authenticator at their first sign-in. There's no public sign-up. Admins can also make someone an admin or a member, disable them (they're signed out at once), set a new temporary password, reset their two-factor authentication (lost phone), or delete them with all their data. There must always be at least one enabled admin, so the last one can't disable, demote or delete themselves.

**Each user's data is their own.** Transactions, accounts, budgets, periods, recurring rules, import rules, settings and backups live in that user's folder, and every page, export, import and restore acts on the signed-in user's data only. Admins manage users, not their finances. Exports never include users, passwords or sessions.

**Profile** (Settings → Profile, or the menu under your name): change your username or password, move to a new authenticator, make new recovery codes, and sign out every other session.

**Sessions** last 24 hours and survive server restarts. Changing your password, moving to a new authenticator, being disabled or having your password reset ends your other sessions immediately.

**Brute force:** failed sign-ins (wrong password or wrong code) lock out the client IP after 5 failures and the username after 10, for 1 minute, doubling up to 1 hour. An unknown username and a wrong password get the same answer in the same time, so nobody can find out which usernames exist.

**Locked out?** If no admin can sign in (forgotten password, lost phone and recovery codes), use the command line on the server. It works while the server runs:

```bash
npm run users -- list
npm run users -- reset-password admin     # asks for the new password (or pipe it in)
npm run users -- reset-totp admin         # set up a new authenticator at next sign-in
npm run users -- enable someone

# Docker: run it as the node user, so the files keep their owner
docker compose exec -u node aerarium node dist-server/server/src/cli.js reset-totp admin
```

---

## Data

Everything is in the `data/` folder (`/app/data` in Docker), created on the first start and excluded from version control:

```
data/
├── users.json              who can sign in: usernames, scrypt password hashes, roles, TOTP secrets (0600)
├── sessions.json           signed-in sessions: SHA-256 hashes of the tokens only (0600)
├── users/<user id>/
│   ├── aerarium.json       that user's data
│   └── backups/            that user's automatic backups
├── migration.json          what the first start did (see below)
└── legacy-pre-users/       a copy of the single-user data, if there was any (see below)
```

Every save writes a temporary file and renames it over the old one, so a crash or a full disk never leaves a half-written file.

If a user's data file can't be read (invalid JSON, wrong structure), the server refuses to read or change it rather than starting from empty data, and the app says so. Restore a backup from **Settings → Backups**, or fix the file by hand.

**Automatic backups** are kept in each user's `backups/` folder: one copy before the first change of each day (the last 30) and one before every restore (the last 10). Settings lists them, with download and restore buttons.

**To back up your data** elsewhere, use the **Export** button in Settings. To back up the whole install (every user, and their sign-ins), copy the `data/` folder.

**To restore**, use the **Import** button in Settings and select a previously exported file. The file is checked first; you then see how many records it holds compared with now, and confirm. Your current data is saved under Backups before being replaced. Only your own data is replaced.

### Upgrading to user accounts

Versions before user accounts kept everything in one `data/aerarium.json` and signed in with a single `AERARIUM_PASSWORD`. Upgrade as usual (`git pull` then `docker compose up -d --build`, or `npm ci && npm run build` and restart), keeping `AERARIUM_PASSWORD` set for this one start. The first start then:

1. creates an admin named `admin` (or `AERARIUM_ADMIN_USERNAME`) whose password is `AERARIUM_PASSWORD`;
2. copies `aerarium.json` and `backups/` to `data/legacy-pre-users/`, checked against their SHA-256, and leaves that copy there;
3. moves them into the admin's folder, `data/users/<id>/`, unchanged byte for byte;
4. logs each step, and records it in `data/migration.json`.

Then sign in as `admin` with your old password, set up two-factor authentication, and everything is there: transactions, settings, backups. Create the other users from Settings → Users. You can then remove `AERARIUM_PASSWORD` from `.env`, and delete `data/legacy-pre-users/` once you're happy.

The migration runs once. If the server stops half way (crash, power cut), the next start picks it up where it was, without losing or duplicating anything; if it finds something it can't explain (say, different files in both places), it stops with a message and changes nothing. In Docker, everything stays in the same `/app/data` volume, so nothing needs to change in `docker-compose.yml`.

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
