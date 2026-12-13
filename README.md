# Open-Source Self-Hosted Hotel PMS

A single-property, self-hosted Hotel Property Management System built with React, TypeScript, Express, and a unified SQL repository supporting **PostgreSQL 16**, **MySQL 8.4**, and **SQLite** (local development fallback).

Every installation starts completely empty—zero hardcoded hotel names, zero demo rooms, zero fake guests, and zero pre-seeded pricing or legal boilerplate. All property branding, room inventory, dynamic pricing rules, payment gateways, authentication policies, and legal notices are configured after deployment from `/admin`.

---

## Architecture & Strict Route Isolation

To keep guest experiences clean and prevent staff or administrative tooling from leaking to guests, the application enforces isolated public/guest surfaces and protected operational consoles:

| Route | Audience | Authentication & Purpose |
| :--- | :--- | :--- |
| `/` | Guests | **Local Check-In Access Only** (Room Number + 6-character Check-In Code). Displays an optional **"Book a Room"** button linking to `/book` when online booking is enabled. Shows active stay details, room folio ledger, activity booking, online balance payment (subject to threshold routing), and check-in/checkout PDF downloads. Zero links to `/staff` or `/admin`. |
| `/book` | Prospective Guests | **Public Online Room Booking** (toggleable in `/admin/settings`). Supports date & guest search, live room-category availability with dynamic night-by-night pricing and taxes, legal consent & CAPTCHA verification, atomic 20-minute `PENDING_PAYMENT` inventory holds for hosted gateway checkout, or immediate `CONFIRMED` counter settlement when above the online limit or without a configured gateway. Never reveals internal room numbers or check-in codes prior to front-desk check-in. Zero links to `/staff` or `/admin`. |
| `/loyalty` | Loyalty Members | **WorkOS AuthKit** (OAuth/PKCE redirect flow configured in `/admin`). Displays loyalty points balance, tier progress, earn/redeem history, and optional stay linking by Last Name + Check-In Code. Zero links to `/staff` or `/admin`. |
| `/staff` | Front Desk & Housekeeping | **OIDC SSO** (Domain allowlist or Email Whitelist with auto-provisioning) plus optional Administrator-toggled Local Testing Login. Hosts the Front Desk Tape Chart, check-in/check-out operations, room moves, folio adjustments, counter payments, and Housekeeping / Maintenance workflows. |
| `/admin` | Master Admin, Admin & Manager | **Role-Based Admin Console** for Property Settings, Rooms & Bulk CSV/Excel Import, Dynamic Yield Pricing Modifiers, Activities Catalog & Categories, Loyalty Program Tiers, Bot Protection, Legal & Compliance, Staff Directory, and immutable Audit Logs (with `MASTER_ADMIN`-only 30-day retention controls). |
| `/legal/terms`, `/legal/privacy`, `/legal/cookies` | Public (Conditional) | Built-in escaped plain-text document pages served only when the corresponding policy mode is set to **Built-in Plain-Text Page** (`HOSTED_TEXT`). Returns `404` when `DISABLED` or `EXTERNAL_URL`. |
| `/404` & Unknown Routes | Public | Custom clean 404 page with a direct **"Go Back to Guest Login"** link (`/`) and dynamic legal footer. Rendered for unknown URLs as well as disabled `/book` or unconfigured `/legal/*` routes. Zero links to `/staff` or `/admin`. |

---

## Core Capabilities

- **Integer-Cents Accounting**: Every rate, tax basis point calculation, dynamic price modifier, activity charge, counter payment, void/credit note, and loyalty redemption stores and computes exact integer minor units (`cents`) with tabular numeral formatting across the UI and clean major-currency inputs on all forms.
- **Self-Service Room Booking (`/book`) & Atomic Inventory Holds**: Prospective guests search available room categories by dates and occupancy (never exposing physical room numbers or other guests' data). Online-payable stays create a 20-minute `PENDING_PAYMENT` inventory hold that promotes to `CONFIRMED` upon verified Stripe/Airwallex webhook settlement, or expires automatically so unpaid rooms return to inventory.
- **Atomic Reservation & Activity Booking**: Row-level half-open date checks (`newCheckIn < existingCheckOut AND newCheckOut > existingCheckIn`) prevent double-booking rooms, and slot-capacity transactions prevent overbooking guest activities.
- **Dynamic Yield Pricing Engine (`/admin/pricing`)**: Configure priority-ordered `STACKABLE` or `EXCLUSIVE` rules scoped to the entire hotel, specific room types, specific floors, or individual rooms, triggered by seasonal windows, days of week, or live occupancy/availability thresholds. Reservations freeze an immutable pricing snapshot at booking time.
- **Threshold-Based Payment Routing & Webhooks**: Admins configure **Stripe** or **Airwallex** credentials (encrypted at rest with AES-256-GCM) alongside an online payment cap (`PER_TRANSACTION` or `PER_STAY`). Totals exceeding the cap automatically route to Front Desk counter settlement (`CASH`, `EFTPOS`, or `BANK_TRANSFER`). Webhook handlers verify raw-body cryptographic signatures and deduplicate events idempotently.
- **Pluggable Bot Protection (`/admin/settings` -> Security / Bot Protection)**: Supports **Cap Self-Hosted Embedded (`CAP_EMBEDDED` via `capjs-core`)** and **Self-Hosted ALTCHA Proof-of-Work** (both zero external API keys, with single-use replay protection), **Cap Standalone (`capd`)**, **Cloudflare Turnstile**, **Google reCAPTCHA v2/v3**, and **hCaptcha**, with per-action toggles for guest, booking, and loyalty actions (`onlineRoomSearch`, `onlineRoomBooking`, `guestStayLogin`, `loyaltyStayLink`, `activityBooking`, `guestPayment`). Staff OIDC SSO and Admin logins remain strictly exempt.
- **Legal & Compliance Module (`/admin/settings` -> Legal & Compliance)**: Three independent policies (Terms of Service, Privacy Policy, Cookie Policy), each defaulting to `DISABLED`, supporting `EXTERNAL_URL` (strict `http://`/`https://` validation) or `HOSTED_TEXT` (plain-text escaping, zero raw HTML injection). Enabling Terms or Privacy adds footer links and a required `"I agree"` consent checkbox (enforced on both client and API with audit logging); enabling Cookie Policy adds a dismissible cookie notice banner.
- **Audit Log 30-Day Retention (`/admin/audit`)**: Exclusively accessible to `MASTER_ADMIN` (`ADMIN` and `MANAGER` receive `403 RBAC_DENIED`). Supports an automatic 30-day cleanup scheduler and manual purge trigger, always deleting records older than 30 days while permanently preserving `AUDIT_LOG_PURGE` compliance entries.
- **PDF Receipts & Invoices**: Server-side PDFKit generation for Check-In Folio Receipts and sequential Final Tax Invoices (`INV-YYYY-XXXX`), with optional SMTP email delivery.

---

## Quickstart: Ubuntu / Linux Self-Hosting (Recommended)

> **Production Guide:** Follow the complete step-by-step **[Linux Self-Hosting Guide (`LINUX_SETUP.md`)](./LINUX_SETUP.md)** for Docker Compose, PostgreSQL/MySQL setup, Caddy & Nginx TLS reverse proxy configs, UFW firewall hardening, backups, upgrades, and `MASTER_ADMIN` recovery.

The included `./setup.sh` script installs Docker Engine and the Compose plugin if needed, prompts for database engine (**PostgreSQL 16** or **MySQL 8.4**), Master Admin credentials, generates a 256-bit `MASTER_ENCRYPTION_KEY`, writes `.env` (`chmod 600`), and launches the stack:

```bash
git clone https://github.com/Evercraft-Studios/Stay.PMS
cd <repo-directory>
chmod +x setup.sh
sudo ./setup.sh
```

After startup completes:
1. Open `https://your-domain/admin` (or `http://localhost:3000/admin`) and sign in with your `MASTER_ADMIN_EMAIL` and `MASTER_ADMIN_PASSWORD`.
2. Configure Property & Branding settings, Room Types, and Rooms (manually or via CSV/XLSX bulk import).
3. Put a TLS reverse proxy (Caddy or Nginx — see [LINUX_SETUP.md](./LINUX_SETUP.md#6-reverse-proxy--tls-https)) in front of port `3000` and set `APP_URL` to your `https://` origin before enabling Stripe/Airwallex webhooks, OIDC SSO, or WorkOS AuthKit.

---

## Manual Docker Compose Deployment

1. Copy the environment template and generate secrets:
   ```bash
   cp .env.example .env
   openssl rand -hex 32   # Paste into MASTER_ENCRYPTION_KEY
   ```
2. Edit `.env` with `DB_TYPE=postgres` (or `mysql`), matching `DATABASE_URL`, `APP_URL`, `MASTER_ADMIN_EMAIL`, and `MASTER_ADMIN_PASSWORD`.
3. Start the desired profile:
   ```bash
   # PostgreSQL 16 profile
   docker compose --profile postgres up -d --build

   # Or MySQL 8.4 profile
   docker compose --profile mysql up -d --build
   ```
4. Check health status:
   ```bash
   docker compose --profile postgres ps
   curl -fsS http://localhost:3000/api/health
   ```

Persistent Docker volumes store database files (`db_data`), uploaded property/activity images (`uploads_data` -> `/app/uploads`), and fallback data (`app_local_data`). See [LINUX_SETUP.md](./LINUX_SETUP.md#8-backup--restore) for backup and restore commands.

---

## Local Development

Requirements: **Node.js 22+** and **npm**.

```bash
npm install
cp .env.example .env
npm run dev
```

- When `DB_TYPE` is unset or `sqlite`, the server automatically creates and migrates `data/preview.db`.
- Leave `MASTER_ADMIN_EMAIL` and `MASTER_ADMIN_PASSWORD` empty in local `.env` to test the first-run Master Admin claim screen at `/admin`.

### Verification Commands

```bash
npm run lint    # TypeScript type-checking (tsc --noEmit)
npm test        # Full unit + HTTP integration test suite
npm run build   # Vite client bundle + esbuild server bundle -> dist/server.mjs
```

---

## Security Highlights

- Encrypted DB storage (`AES-256-GCM`) for payment keys, webhook secrets, SMTP passwords, OIDC client secrets, WorkOS API keys, and third-party CAPTCHA secrets—never exposed on any `GET` endpoint.
- Immutable `MASTER_ADMIN` privileges and strict server-side RBAC boundaries across `ADMIN`, `MANAGER`, `FRONT_DESK`, and `HOUSEKEEPING`.
- Cryptographic CSRF `state` parameters for both OIDC and WorkOS callbacks plus HMAC-signed `HttpOnly` cookie storage for Loyalty sessions.
- See [SECURITY.md](./SECURITY.md) for deployment hardening and vulnerability reporting.

---

## Third-Party Integrations & Trademarks

This software optionally integrates with or runs alongside third-party services and external platforms configured by the property administrator. None of these external services are bundled inside this repository:

- **WorkOS AuthKit**, **Stripe**, **Airwallex**, **Cloudflare Turnstile**, **Google reCAPTCHA**, **hCaptcha**, **Cap**, **PostgreSQL**, **MySQL**, and **Google Fonts CDN** (`Fraunces`, `Plus Jakarta Sans`, `JetBrains Mono`) are trademarks or registered trademarks of their respective owners.
- References to these names are strictly for descriptive compatibility and configuration guidance; this project is an independent open-source project and is not affiliated with, sponsored by, or endorsed by any of these third-party organizations.
- Open-source package copyright notices and license attributions are documented in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

---

## License

Licensed under the [MIT License](./LICENSE).  
Copyright (c) 2026 **@canialhk**.  
See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for third-party package attributions.
