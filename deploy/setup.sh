#!/usr/bin/env bash
# Banpani one-shot deploy / update script. Run as root on a fresh Ubuntu droplet:
#   curl -fsSL https://raw.githubusercontent.com/khyontekai-ai/banpani/main/deploy/setup.sh | bash
# Re-running it later pulls the latest code and restarts (safe & idempotent).
set -euo pipefail

REPO="https://github.com/khyontekai-ai/banpani.git"
DIR="/opt/banpani"
DATA_DIR="/var/lib/banpani"

if [ -f /etc/banpani.env ] && grep -q "^BANPANI_DB=$DIR/server/banpani.db$" /etc/banpani.env; then
  echo "Move the legacy database and uploads to $DATA_DIR before switching to the unprivileged service. See deploy/README.md." >&2
  exit 1
fi

echo "==> Installing Node 22, git, nginx"
export DEBIAN_FRONTEND=noninteractive
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
apt-get install -y git nginx openssl sqlite3 >/dev/null

echo "==> Fetching code"
if [ -d "$DIR/.git" ]; then git -C "$DIR" pull --ff-only; else git clone "$REPO" "$DIR"; fi

echo "==> Environment (admin key generated once)"
id banpani >/dev/null 2>&1 || useradd --system --user-group --home-dir "$DATA_DIR" --shell /usr/sbin/nologin banpani
install -d -m 0750 -o banpani -g banpani "$DATA_DIR/db" "$DATA_DIR/uploads" "$DATA_DIR/backups"
if [ ! -f /etc/banpani.env ]; then
  (umask 077; cat > /etc/banpani.env <<EOF
PORT=8080
BANPANI_HOST=127.0.0.1
BANPANI_TRUST_PROXY=1
BANPANI_ADMIN_KEY=$(openssl rand -hex 32)
BANPANI_IP_SALT=$(openssl rand -hex 32)
BANPANI_DB=$DATA_DIR/db/banpani.db
BANPANI_UPLOADS=$DATA_DIR/uploads
EOF
  )
  echo "    (new admin key written to /etc/banpani.env)"
fi

echo "==> systemd service"
cp "$DIR/deploy/banpani.service" /etc/systemd/system/banpani.service
systemctl daemon-reload
systemctl enable banpani >/dev/null 2>&1 || true
systemctl restart banpani
sleep 2
BANPANI_DB="$DATA_DIR/db/banpani.db" node --experimental-sqlite "$DIR/server/report.js" >/dev/null 2>&1 || true

echo "==> nginx reverse proxy"
# Install the base config only on first setup. After certbot runs it OWNS this file
# (adds the HTTPS server block + redirect), so re-deploys must NOT overwrite it.
if [ ! -f /etc/nginx/sites-available/banpani ]; then
  cp "$DIR/deploy/nginx.conf" /etc/nginx/sites-available/banpani
  ln -sf /etc/nginx/sites-available/banpani /etc/nginx/sites-enabled/banpani
  rm -f /etc/nginx/sites-enabled/default
fi
nginx -t && systemctl reload nginx

echo "==> cron: auto weather (3h), 6h report, hourly DB backup"
cat > /etc/cron.d/banpani <<EOF
0 */6 * * * root cd $DIR && BANPANI_DB=$DATA_DIR/db/banpani.db /usr/bin/node --experimental-sqlite server/report.js >/dev/null 2>&1
0 * * * * banpani umask 077 && /usr/bin/sqlite3 $DATA_DIR/db/banpani.db ".backup '$DATA_DIR/backups/banpani-\$(date +\%H).db'" >/dev/null
EOF

echo ""
echo "==> DONE. Status:"
systemctl is-active banpani && echo "    banpani: active"
echo "    Try:        curl -s localhost:8080/api/state | head -c 80"
echo "    Next:       point banpani.org DNS at this server, then run certbot for HTTPS."
