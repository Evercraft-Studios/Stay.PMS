# Linux Self-Hosting Guide (Ubuntu / Debian)

This guide covers deploying the Open-Source Self-Hosted Hotel PMS on a production Linux server (**Ubuntu 22.04 / 24.04 LTS** or **Debian 12**) using Docker Compose, **PostgreSQL 16** or **MySQL 8.4**, and HTTPS reverse proxying (**Caddy** or **Nginx**).

---

## 1. Prerequisites

- A Linux server (minimum **2 vCPU / 2 GB RAM** recommended; **20+ GB SSD**).
- A registered domain name with DNS `A`/`AAAA` records pointing to your server's public IPv4/IPv6 address (required for HTTPS TLS, OIDC Staff SSO, WorkOS Loyalty AuthKit, and Stripe/Airwallex webhooks).
- Root or `sudo` shell access.
- **Docker Engine** and **Docker Compose v2** (`docker compose` plugin):

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg openssl ufw
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg
echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
```

> On Debian, replace `ubuntu` with `debian` in the Docker APT repository URL.

---

## 2. Clone the Repository

```bash
sudo mkdir -p /opt/hotel-pms
sudo chown "$USER":"$USER" /opt/hotel-pms
git clone https://github.com/Evercraft-Studios/Stay.PMS.git /opt/hotel-pms
cd /opt/hotel-pms
```

---

## 3. Configure Environment (`.env`)

You can either run the interactive installer (`./setup.sh`) or configure `.env` manually.

### Option A: Interactive Setup Script (Recommended)

`./setup.sh` installs Docker if missing, prompts for your database engine (**PostgreSQL 16** or **MySQL 8.4**), sets up the initial immutable `MASTER_ADMIN` credentials, generates a 256-bit `MASTER_ENCRYPTION_KEY`, writes `.env` with `0600` permissions, and boots the stack:

```bash
chmod +x setup.sh
sudo ./setup.sh
```

### Option B: Manual `.env` Configuration

1. Copy `.env.example` and generate a cryptographic key:
   ```bash
   cp .env.example .env
   openssl rand -hex 32
   ```
2. Edit `.env` with your production values (`chmod 600 .env`):
   - **PostgreSQL 16 configuration:**
     ```dotenv
     NODE_ENV=production
     PORT=3000
     APP_URL=https://pms.yourdomain.com
     DB_TYPE=postgres
     DB_NAME=hotel_pms
     DB_USER=pms_user
     DB_PASSWORD=replace_with_strong_random_password
     DATABASE_URL=postgresql://pms_user:replace_with_strong_random_password@postgres:5432/hotel_pms
     MASTER_ADMIN_EMAIL=owner@yourdomain.com
     MASTER_ADMIN_PASSWORD=replace_with_strong_admin_password
     MASTER_ENCRYPTION_KEY=<64-hex-characters-from-openssl>
     ```
   - **MySQL 8.4 configuration:**
     ```dotenv
     NODE_ENV=production
     PORT=3000
     APP_URL=https://pms.yourdomain.com
     DB_TYPE=mysql
     DB_NAME=hotel_pms
     DB_USER=pms_user
     DB_PASSWORD=replace_with_strong_random_password
     MYSQL_ROOT_PASSWORD=replace_with_strong_root_password
     DATABASE_URL=mysql://pms_user:replace_with_strong_random_password@mysql:3306/hotel_pms
     MASTER_ADMIN_EMAIL=owner@yourdomain.com
     MASTER_ADMIN_PASSWORD=replace_with_strong_admin_password
     MASTER_ENCRYPTION_KEY=<64-hex-characters-from-openssl>
     ```

> **Important:** Back up your `MASTER_ENCRYPTION_KEY` in a secure password manager or secrets vault. All API secrets saved inside Admin Settings (SMTP passwords, OIDC client secrets, WorkOS keys, Stripe/Airwallex keys, and third-party CAPTCHA secrets) are encrypted with AES-256-GCM using this key.

---

## 4. Start the Containers

The app automatically runs idempotent SQL schema creation/migrations on boot via `server.ts`. Start only the database profile matching `DB_TYPE`:

```bash
# For PostgreSQL 16:
docker compose --profile postgres up -d --build

# Or for MySQL 8.4:
docker compose --profile mysql up -d --build
```

Verify containers and health endpoint:

```bash
docker compose --profile postgres ps   # or --profile mysql ps
curl -fsS http://127.0.0.1:3000/api/health
```

Expected response: `{"ok":true,"dbType":"postgres","dbConnected":true}`.

---

## 5. Firewall Setup (UFW)

Never expose port `3000`, PostgreSQL (`5432`), or MySQL (`3306`) to the public internet. Only allow SSH (`22`), HTTP (`80`), and HTTPS (`443`), and terminate TLS in a reverse proxy on the host:

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status
```

*(Optional hardening)*: In `docker-compose.yml`, you may also change port mapping `"${PORT:-3000}:3000"` to `"127.0.0.1:${PORT:-3000}:3000"` so Docker itself binds strictly to loopback on the host.

---

## 6. Reverse Proxy & TLS (HTTPS)

Set `APP_URL=https://pms.yourdomain.com` in `.env` so OIDC redirects, WorkOS AuthKit callbacks, Stripe/Airwallex return URLs, and `Secure` session cookies operate over HTTPS.

### Option A: Caddy (Automatic Let's Encrypt HTTPS)

Install Caddy and edit `/etc/caddy/Caddyfile`:

```caddyfile
pms.yourdomain.com {
  encode zstd gzip
  reverse_proxy 127.0.0.1:3000
}
```

Caddy automatically sets `X-Forwarded-For`, `X-Forwarded-Proto`, and `Host`, and renews TLS certificates automatically. Reload with:

```bash
sudo systemctl reload caddy
```

### Option B: Nginx + Certbot

Install Nginx and Certbot (`sudo apt-get install -y nginx certbot python3-certbot-nginx`), then create `/etc/nginx/sites-available/hotel-pms`:

```nginx
server {
    listen 80;
    server_name pms.yourdomain.com;

    client_max_body_size 10M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;
    }
}
```

Enable the site and issue an HTTPS certificate:

```bash
sudo ln -s /etc/nginx/sites-available/hotel-pms /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d pms.yourdomain.com
```

Verify that webhooks and OAuth callbacks can reach:
- `https://pms.yourdomain.com/api/webhooks/stripe`
- `https://pms.yourdomain.com/api/webhooks/airwallex`
- `https://pms.yourdomain.com/api/auth/staff/oidc/callback`
- `https://pms.yourdomain.com/api/auth/loyalty/workos/callback`

---

## 7. First-Run `/admin` Configuration Checklist

Because fresh installs ship with zero hardcoded property content or demo rules:

1. Navigate to `https://pms.yourdomain.com/admin` and sign in using `MASTER_ADMIN_EMAIL` / `MASTER_ADMIN_PASSWORD` (note: local login at `/admin` is the hidden administrative entry; `/` and `/loyalty` never link to `/admin` or `/staff`).
2. **Property & Branding** (`/admin/settings`): Set Hotel Name, Tagline, Logo upload (PNG/JPG/WebP), Address, Tax ID, Currency, Check-In / Check-Out times, Tax Rate (basis points / `%`), and whether `/book` public online booking is enabled.
3. **Room Types & Rooms** (`/admin/rooms`): Create Room Types (with major-currency nightly base rates) and add Rooms (manually or via the CSV/XLSX bulk importer template).
4. **Dynamic Pricing Rules** (`/admin/pricing`): Optionally configure seasonal, weekday, or occupancy yield modifiers.
5. **Payments** (`/admin/settings/payments`): Configure Stripe or Airwallex keys + webhook signing secrets and set your online payment limit policy (`PER_TRANSACTION` or `PER_STAY`).
6. **Staff OIDC SSO** (`/admin/settings`): Configure your Identity Provider's Issuer URL, Client ID/Secret, copy the shown callback URL, and choose `ALLOWED_DOMAINS` or `EMAIL_WHITELIST`.
7. **Loyalty & WorkOS AuthKit** (`/admin/loyalty` & `/admin/settings`): Enable Loyalty tiers if desired and enter WorkOS Client ID, API Key, and Redirect URI (`/api/auth/loyalty/workos/callback`).
8. **Bot Protection (CAPTCHA)** (`/admin/settings`): Choose **ALTCHA (Self-Hosted Proof-of-Work)** for zero-external-dependency bot protection, or Cloudflare Turnstile / reCAPTCHA / hCaptcha, and select which public/guest actions to protect.
9. **Legal & Compliance** (`/admin/settings`): Configure Terms of Service, Privacy Policy, and Cookie Policy (`DISABLED`, `EXTERNAL_URL`, or `HOSTED_TEXT`).
10. **Audit Retention** (`/admin/audit`): Optionally enable automatic 30-day audit cleanup (restricted strictly to `MASTER_ADMIN`).

---

## 8. Backup & Restore

Back up both the **SQL database** and the **uploaded assets volume** (`/app/uploads`, volume `uploads_data`) together. Keep encrypted copies off-server along with your `.env` (`MASTER_ENCRYPTION_KEY`).

### Backup PostgreSQL 16 + Uploads

```bash
BACKUP_DIR="/opt/backups/$(date +%F)"
mkdir -p "$BACKUP_DIR"

# 1. PostgreSQL dump
source /opt/hotel-pms/.env
docker exec hotel-pms-postgres pg_dump -U "$DB_USER" -Fc "$DB_NAME" > "$BACKUP_DIR/hotel_pms.pgdump"

# 2. Uploaded images volume (/app/uploads)
docker run --rm \
  -v hotel-pms_uploads_data:/source:ro \
  -v "$BACKUP_DIR":/backup \
  alpine tar -czf /backup/uploads.tar.gz -C /source .
```

> Verify the exact Docker volume prefix (`docker volume ls | grep uploads_data`).

### Restore PostgreSQL 16 + Uploads

```bash
docker compose --profile postgres stop app
source /opt/hotel-pms/.env

# Restore PostgreSQL
docker exec -i hotel-pms-postgres pg_restore -U "$DB_USER" -d "$DB_NAME" --clean --if-exists < "$BACKUP_DIR/hotel_pms.pgdump"

# Restore /app/uploads
docker run --rm \
  -v hotel-pms_uploads_data:/dest \
  -v "$BACKUP_DIR":/backup:ro \
  alpine sh -c "rm -rf /dest/* && tar -xzf /backup/uploads.tar.gz -C /dest && chown -R 1000:1000 /dest"

docker compose --profile postgres start app
```

### Backup & Restore MySQL 8.4

```bash
# Backup
source /opt/hotel-pms/.env
docker exec hotel-pms-mysql mysqldump -u "$DB_USER" -p"$DB_PASSWORD" --single-transaction "$DB_NAME" > "$BACKUP_DIR/hotel_pms.sql"

# Restore
docker compose --profile mysql stop app
docker exec -i hotel-pms-mysql mysql -u "$DB_USER" -p"$DB_PASSWORD" "$DB_NAME" < "$BACKUP_DIR/hotel_pms.sql"
docker compose --profile mysql start app
```

---

## 9. Updating Containers Safely

1. Take a fresh database + uploads backup (Section 8).
2. Pull the latest source and rebuild the `app` image without removing persistent volumes:

```bash
cd /opt/hotel-pms
git pull
docker compose --profile postgres up -d --build   # or --profile mysql
```

Never run `docker compose down -v` in production—the `-v` flag deletes `db_data` and `uploads_data`.

---

## 10. Recovering `MASTER_ADMIN` Password

On every server boot, `bootstrapMasterAdmin()` synchronizes the immutable `MASTER_ADMIN` user from `MASTER_ADMIN_EMAIL` and `MASTER_ADMIN_PASSWORD` when both are set in `.env`:

1. Update `MASTER_ADMIN_PASSWORD` (and `MASTER_ADMIN_EMAIL` if needed) in `/opt/hotel-pms/.env`.
2. Restart the app container:
   ```bash
   cd /opt/hotel-pms
   docker compose up -d app
   ```
3. Sign in at `/admin` with the updated credentials (an immutable `MASTER_ADMIN_BOOTSTRAPPED` entry is recorded in the audit log).
