# Security Policy & Production Hardening Guide

## Supported Versions

Security patches target the latest commit on the main branch.

## Reporting a Vulnerability

Please **do not** open public GitHub issues for suspected security vulnerabilities.

1. Contact the security team privately by reporting a vulnerability on Github under Security and qualtiy → Report a vulnerabiliy with:
   - Affected endpoint, component, or configuration path
   - Reproduction steps or proof of concept
   - Assessed impact (data exposure, privilege escalation, payment bypass, XSS, etc.)
   - Supporting evidence
2. Allow reasonable time for developers to verify and patch the issue before public disclosure.

---

## Security Architecture Summary

- **Encryption at Rest (`MASTER_ENCRYPTION_KEY`)**: Payment gateway API/webhook secrets, WorkOS API keys, OIDC client secrets, SMTP passwords, and external CAPTCHA secrets are encrypted with `AES-256-GCM` before database persistence. No `GET` API endpoint returns decrypted secret values.
- **Role-Based Access Control (RBAC)**:
  - `MASTER_ADMIN`: Immutable owner bootstrapped via environment variables or one-time first-run setup; cannot be deleted or downgraded via UI/API. Exclusively authorized to configure or trigger 30-day audit log retention cleanups (`/api/admin/audit-logs/retention`, `/api/admin/audit-logs/purge`), which always preserve `AUDIT_LOG_PURGE` compliance entries permanently.
  - `ADMIN`: Manages system settings, payment providers, OIDC/WorkOS config, CAPTCHA, Legal & Compliance, pricing rules, and users; explicitly blocked (`403 RBAC_DENIED`) from audit log retention/purge controls.
  - `MANAGER`: Manages rooms, room types, activities, reservations, rate overrides (with reason), and view-only pricing modifiers; blocked from system settings, audit log deletion/retention, and admin accounts.
  - `FRONT_DESK` & `HOUSEKEEPING`: Restricted to front-desk operations and room readiness routes.
  - Guest (`CHECKIN_CODE`) and Loyalty (`WORKOS_AUTHKIT`) tokens are rejected (`401`) from all `/api/desk/*`, `/api/staff/*`, and `/api/admin/*` endpoints.
- **Route Isolation & Pre-Check-In Privacy**:
  - Public/guest surfaces (`/`, `/book`, `/loyalty`, `/legal/*`, `/404`) expose zero navigation links or references to `/staff` or `/admin`.
  - Public booking endpoints (`/api/public/book*`) return availability and confirmation metadata strictly by room category and reservation reference (`RES-XXXXXX`), never exposing physical room numbers (`roomNumber`), `roomId`, other guests' records, or 6-character Check-In Codes before physical front-desk check-in.
- **Session & Callback Hardening**:
  - WorkOS AuthKit sessions are persisted in an HMAC-signed `HttpOnly`, `SameSite=Lax` cookie (`loyalty_session`) backed by SHA-256 hashed server session records.
  - OIDC and WorkOS authorization flows bind an expiration-checked, HMAC-signed `state` token to reject forged callbacks.
- **Plain-Text Escaping & Safe URLs**:
  - Admin-hosted legal documents (`/legal/terms`, `/legal/privacy`, `/legal/cookies`) render as React-escaped plain text (`whitespace-pre-wrap`) with zero raw HTML injection.
  - External legal policy URLs, OIDC issuers, and WorkOS redirects validate strictly for `http://` or `https://` schemes, rejecting `javascript:` and `data:` URIs.
- **Bot & Replay Protection**:
  - Public Room Booking search/submit, Guest Stay Login, Loyalty actions, Activity booking, and Guest Payments support configurable ALTCHA proof-of-work challenges with short TTL and single-use replay tracking, alongside Turnstile, reCAPTCHA, and hCaptcha. Staff OIDC SSO and Admin logins remain exempt.
- **Financial & Concurrency Integrity**:
  - All monetary math uses integer minor units (`cents`) and integer tax basis points.
  - Overlapping reservations (including active 20-minute `PENDING_PAYMENT` booking holds) and activity slot over-capacity bookings are rejected atomically (`409 Conflict`). Stale unpaid holds automatically release on expiry or gateway session failure.
  - Stripe and Airwallex webhooks validate raw-body HMAC signatures and enforce idempotent processing via `WebhookEvent` deduplication.

---

## Production Deployment Checklist

1. **Set a 256-bit `MASTER_ENCRYPTION_KEY`**: Generate via `openssl rand -hex 32`. Never rotate or lose this key without re-saving encrypted Admin credentials.
2. **Terminate TLS via Reverse Proxy**: Always serve the app behind HTTPS (`APP_URL=https://...`) so session cookies carry the `Secure` attribute and OAuth/webhook traffic is encrypted in transit.
3. **Provision Dedicated SQL Database**: Use PostgreSQL 16 or MySQL 8.4 via `docker-compose.yml` rather than SQLite in multi-worker or production deployments.
4. **Lock `.env` Permissions**: Keep `.env` at `0600` outside version control and mount persistent volumes (`db_data`, `uploads_data`) on backed-up storage.
5. **Verify Redirect URIs & Webhooks**: Register the exact `{APP_URL}/api/auth/staff/oidc/callback`, `{APP_URL}/api/auth/loyalty/workos/callback`, and `/api/webhooks/{stripe|airwallex}` endpoints in external provider dashboards.
