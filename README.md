# Galerie

A bilingual EN/FR gallery for one-of-a-kind artworks. React/Vite presents the storefront;
a Node.js 24 server and SQLite provide the catalog, orders, stock reservations, image storage
and the owner-only administration area. The app does not collect card numbers or charge a customer.

## Run locally

```sh
npm ci
npm test
npm run build
npm start
```

Open <http://127.0.0.1:3000/>; open <http://127.0.0.1:3000/admin> for administration.
For frontend hot reload, keep the backend running and use `npm run dev` in another terminal.
Vite proxies `/api` to the local backend. The storefront needs a server and can't place orders
from Vite Preview or GitHub Pages.

The local server seeds the demo catalog. Orders are disabled by default.
To exercise a test order using fictional data and no outside integrations:
```sh
DATA_DIR="$(mktemp -d)" ORDERS_ENABLED=true npm start
```

### Admin access

Generate a unique administrator password in a password manager and keep it there.
In Bash, paste it only into this hidden local prompt. The command produces a password hash,
not the password. Store that hash in the server's environment secrets, not in Git.

```bash
read -rs -p 'Admin password (16–256 chars): ' gallery_password; printf '\n'
printf '%s' "$gallery_password" | node scripts/hash-password.mjs
unset gallery_password
```

Set `ADMIN_PASSWORD_HASH` to the resulting value and restart the server. Without a hash, the
admin cannot sign in. To rotate access, replace the hash and restart; existing sessions
are revoked. There is one shared owner credential, not an account system with per-staff roles.
Never share the password or hash by chat, in pull requests, or through frontend variables.

## Production

1. Deploy one Node 24 process with a persistent, private data directory. Set `NODE_ENV=production`
   and `PUBLIC_ORIGIN` to your real HTTPS origin without a path. Run behind a TLS reverse proxy
   that preserves `Host`, sets request limits, and forwards only the required application port.
   Set `TRUST_PROXY=1` only if the server is unreachable from the internet except through the
   proxy, and the proxy **overwrites** `X-Forwarded-For` with the verified client IP.
2. Build with the real `VITE_GALLERY_*` display and contact values in the environment. These
   values are public. Use real inventory and image rights, and review the storefront's
   customer notices with the gallery before taking orders. Keep `SEED_DEMO_DATA=false` and use
   a separate data directory for staging. The demo images and descriptions are not sale inventory.
3. Sign in at `/admin`, create artist records and draft artworks, upload photos and make verified
   listings visible. Verify that orders, delivery, returns, payment links or invoices, and
   handling customer data have an owner. Enable `ORDERS_ENABLED=true` only after that review.
4. For Docker, use `compose.yaml` and a private `.env.production.local`. Export public build
   variables before `docker compose up -d --build`. The app port is bound to the host's loopback
   and the `gallery-data` volume must survive container replacement. Do not copy demo SQLite
   files to the production volume. The reverse proxy is not included.
5. Check `GET /api/health` and verify the HTTPS storefront/admin with test data in staging.
   CI tests and builds the app; the old Pages deployment workflow is removed. No hosting
   account, domain, or payment provider is provisioned by this repository.

### Order workflow and data

- The price and availability are checked in SQLite before a one-of-a-kind piece is reserved.
  A conflict does not create an order. Retrying a request with the same idempotency key and
  payload does not create another order. Checkout never reports success just for opening email.
- In the admin queue, confirm a pending request, arrange quoted delivery/pickup and an invoice or
  trusted card payment link outside this app, then mark the order shipped or completed.
  Cancel an unpaid pending/confirmed order manually to release the artwork; there is no timed
  expiry or automatic customer notification. Completion marks the item sold. Confirm any
  actual money movement in the payment provider, not solely in this UI.
- Orders include customer contact details and possibly a delivery address. Limit admin
  access, use an encrypted host disk and encrypted backups, and define a retention policy
  before launch. The app does not implement automatic deletion or customer accounts.
  Use an online SQLite backup (for example `sqlite3 /path/gallery.sqlite ".backup '/private/backup.sqlite'"`)
  or stop the server cleanly before a consistent offline snapshot; do not copy just the main
  database file while WAL writes are active. Restrict backup access and test restores in staging.
- Node serves the built app and API from one origin. HTTPS cookies, session expiry, CSRF checks,
  rate limits, and browser security headers are enabled by the server. Sessions and limit counters
  are process-local. Do not run multiple replicas without replacing that state and selecting a
  data store appropriate to that deployment.
