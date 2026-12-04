# TEDx CS Academy Coimbatore — Ticketing, Payment & E-Ticket Platform

Full-stack ticketing, bank/UPI QR payment collection, payment verification, printable barcode E-Ticket, gate scanner, and SQLite/D1 admin database portal built for **TEDx CS Academy Coimbatore** (`Friday, December 18, 2026` • `CS Hall, CS Academy Coimbatore` • `100 Seats Max` • `Early Bird ₹1,199` / `Standard ₹1,399`).

---

## Local Development (Node.js + SQLite)

```bash
npm install
npm start
```

- **Booking Website:** `http://localhost:3000/`
- **E-Ticket Lookup & Print:** `http://localhost:3000/ticket.html`
- **Admin Portal & Gate Verifier:** `http://localhost:3000/admin.html`
- **Default Admin Passcode:** `tedxcsa2026` (change in **Admin → Bank, QR & Event Setup** or via `ADMIN_PASSCODE`)

---

## Deploy to Cloudflare (Workers + Static Assets + D1)

This project includes a serverless Cloudflare Worker (`src/worker.mjs`), D1 SQLite schema (`migrations/0001_init.sql`), and `wrangler.jsonc`:

1. Log in to Cloudflare:
   ```bash
   npx wrangler login
   ```
2. Create the D1 database and update `database_id` in `wrangler.jsonc`:
   ```bash
   npx wrangler d1 create tedx-cs-academy-db
   ```
3. Apply the schema to D1:
   ```bash
   npm run cf:db:init
   ```
4. Deploy live:
   ```bash
   npm run cf:deploy
   ```
