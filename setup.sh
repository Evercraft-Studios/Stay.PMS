#!/usr/bin/env bash
set -euo pipefail

# Self-Hosted Hotel PMS — Interactive Ubuntu Self-Hosting Setup Script
# Supports Ubuntu 22.04 / 24.04 LTS with Docker Compose (PostgreSQL or MySQL)

echo "============================================================"
echo "  Self-Hosted Hotel PMS — Self-Hosted Ubuntu Setup"
echo "============================================================"
echo ""

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is not installed. Installing Docker Engine & Compose plugin..."
  if [ "$(id -u)" -ne 0 ]; then
    echo "Please re-run with sudo to install Docker: sudo ./setup.sh"
    exit 1
  fi
  apt-get update -y
  apt-get install -y ca-certificates curl gnupg openssl
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
    $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
    tee /etc/apt/sources.list.d/docker.list >/dev/null
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "Error: 'docker compose' plugin is required. Install docker-compose-plugin and retry."
  exit 1
fi

read -r -p "Application public URL [http://localhost:3000]: " APP_URL
APP_URL=${APP_URL:-http://localhost:3000}

read -r -p "HTTP listen port [3000]: " PORT
PORT=${PORT:-3000}

echo ""
echo "Select production SQL database engine:"
echo "  1) PostgreSQL 16 (Recommended)"
echo "  2) MySQL 8.4"
read -r -p "Choose [1/2]: " DB_CHOICE

if [ "$DB_CHOICE" = "2" ]; then
  DB_TYPE="mysql"
else
  DB_TYPE="postgres"
fi

read -r -p "Database name [hotel_pms]: " DB_NAME
DB_NAME=${DB_NAME:-hotel_pms}

read -r -p "Database user [pms_user]: " DB_USER
DB_USER=${DB_USER:-pms_user}

while true; do
  read -r -s -p "Database password (leave blank to auto-generate): " DB_PASSWORD
  echo ""
  if [ -z "$DB_PASSWORD" ]; then
    DB_PASSWORD=$(openssl rand -hex 16)
    echo "Generated strong database password."
    break
  fi
  break
done

MYSQL_ROOT_PASSWORD=$(openssl rand -hex 20)

if [ "$DB_TYPE" = "postgres" ]; then
  DATABASE_URL="postgresql://${DB_USER}:${DB_PASSWORD}@postgres:5432/${DB_NAME}"
else
  DATABASE_URL="mysql://${DB_USER}:${DB_PASSWORD}@mysql:3306/${DB_NAME}"
fi

echo ""
echo "Immutable Master Administrator Bootstrap:"
while true; do
  read -r -p "Master Admin Email: " MASTER_ADMIN_EMAIL
  if [[ "$MASTER_ADMIN_EMAIL" == *"@"*"."* ]]; then
    break
  fi
  echo "Please enter a valid email address."
done

while true; do
  read -r -s -p "Master Admin Password (min 8 chars): " MASTER_ADMIN_PASSWORD
  echo ""
  if [ ${#MASTER_ADMIN_PASSWORD} -lt 8 ]; then
    echo "Password must be at least 8 characters."
    continue
  fi
  read -r -s -p "Confirm Master Admin Password: " MASTER_ADMIN_PASSWORD_CONFIRM
  echo ""
  if [ "$MASTER_ADMIN_PASSWORD" != "$MASTER_ADMIN_PASSWORD_CONFIRM" ]; then
    echo "Passwords do not match. Try again."
    continue
  fi
  break
done

MASTER_ENCRYPTION_KEY=$(openssl rand -hex 32)

cat > .env <<EOF
NODE_ENV=production
PORT=${PORT}
APP_URL=${APP_URL}
DB_TYPE=${DB_TYPE}
DB_NAME=${DB_NAME}
DB_USER=${DB_USER}
DB_PASSWORD=${DB_PASSWORD}
MYSQL_ROOT_PASSWORD=${MYSQL_ROOT_PASSWORD}
DATABASE_URL=${DATABASE_URL}
MASTER_ADMIN_EMAIL=${MASTER_ADMIN_EMAIL}
MASTER_ADMIN_PASSWORD=${MASTER_ADMIN_PASSWORD}
MASTER_ENCRYPTION_KEY=${MASTER_ENCRYPTION_KEY}
EOF

chmod 600 .env
echo ""
echo "Wrote .env with 0600 permissions and generated 256-bit MASTER_ENCRYPTION_KEY."
echo "Starting Self-Hosted Hotel PMS with '${DB_TYPE}' profile..."

docker compose --profile "$DB_TYPE" up -d --build

echo ""
echo "Waiting for database & application healthcheck..."
sleep 6
docker compose --profile "$DB_TYPE" ps

echo ""
echo "============================================================"
echo "  Setup Complete"
echo "  URL:          ${APP_URL}"
echo "  Database:     ${DB_TYPE} (persistent volume 'db_data')"
echo "  Uploads Vol:  /app/uploads (persistent volume 'uploads_data')"
echo "  Master Admin: ${MASTER_ADMIN_EMAIL}"
echo "============================================================"
