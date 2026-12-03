#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 22.04/24.04 VPS to host many schools. Run as root:
#   curl -fsSL <raw link to this file> | bash -s -- nextgenos.in you@example.com https://github.com/<you>/school-erp-system.git
# or copy it to the server and run: bash setup-vps.sh <base-domain> <your-email> <git-repo-url>
set -euo pipefail
BASE=${1:?base domain, e.g. nextgenos.in}; EMAIL=${2:?your email for certificate notices}; REPO=${3:?git URL of your repository}
export DEBIAN_FRONTEND=noninteractive

apt-get update -y
apt-get install -y curl git ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https build-essential python3
# Node.js 22
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs
# Caddy (automatic HTTPS)
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
apt-get update -y && apt-get install -y caddy

id erp >/dev/null 2>&1 || useradd --system --create-home --home-dir /srv/erp --shell /usr/sbin/nologin erp
mkdir -p /srv/erp && chown erp:erp /srv/erp
# A private repository needs a deploy key or token in the URL; see hosting/README.md.
[ -d /srv/erp/app/.git ] || sudo -u erp git clone "$REPO" /srv/erp/app
# One install for the website and the API (npm workspace), then build the website.
sudo -u erp npm --prefix /srv/erp/app ci --no-audit --no-fund
sudo -u erp npm --prefix /srv/erp/app run build

install -m 644 /srv/erp/app/hosting/systemd/erp-web.service /etc/systemd/system/erp-web.service
install -m 644 /srv/erp/app/hosting/systemd/erp-school@.service /etc/systemd/system/erp-school@.service
install -m 644 /srv/erp/app/hosting/Caddyfile /etc/caddy/Caddyfile
mkdir -p /etc/systemd/system/caddy.service.d
printf '[Service]\nEnvironment=ERP_ADMIN_EMAIL=%s\n' "$EMAIL" > /etc/systemd/system/caddy.service.d/erp.conf
ln -sf /srv/erp/app/hosting/erp-host.js /usr/local/bin/erp-host
chmod +x /srv/erp/app/hosting/erp-host.js
systemctl daemon-reload
erp-host init --base "$BASE"
systemctl enable --now erp-web
systemctl restart caddy

# Firewall: web and SSH only.
if command -v ufw >/dev/null; then ufw allow OpenSSH; ufw allow 80/tcp; ufw allow 443/tcp; ufw --force enable; fi

echo
echo "Done. Next:"
echo "  1. DNS: an A record for *.$BASE pointing to this server's IP address."
echo "  2. Add a school:  erp-host add dps --name \"Delhi Public School\" --email office@dps.in"
