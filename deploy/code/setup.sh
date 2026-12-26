#!/usr/bin/env bash
# One-time setup of https://mana.devinhoward.ca on code.devinhoward.ca.
# Run ON CODE from the folder deploy.sh copies it to:  sudo bash ~/mana-deploy/setup.sh
#
# - Creates the `mana` system user (no login, no home) that runs the server.
# - /srv/mana/{app,node} belong to the deploy user (jeeves), so deploys need no root.
#   /srv/mana/{data,backups} belong to mana.
# - Installs mana.service (Fastify on 127.0.0.1:8787), a path unit that restarts it after each
#   deploy, and a nightly SQLite backup timer.
# - Adds the nginx site and gets a Let's Encrypt certificate (webroot, like code's other sites).
#   The :443 SNI router in stream.d already sends unknown names to 127.0.0.1:8443, so it's unchanged.
# Safe to re-run.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run with sudo."; exit 1; }
HERE=$(cd "$(dirname "$0")" && pwd)
DEPLOYER=${SUDO_USER:-jeeves}
DOMAIN=mana.devinhoward.ca
SITE=/etc/nginx/sites-available/$DOMAIN

echo "== user and folders"
getent group mana >/dev/null || groupadd --system mana
id mana >/dev/null 2>&1 || useradd --system --gid mana --no-create-home --home-dir /srv/mana --shell /usr/sbin/nologin mana
install -d -o root -g root -m 755 /srv/mana
install -d -o "$DEPLOYER" -g mana -m 755 /srv/mana/app /srv/mana/node
install -d -o mana -g mana -m 750 /srv/mana/data /srv/mana/backups
touch /srv/mana/app/RELEASE && chown "$DEPLOYER":mana /srv/mana/app/RELEASE

echo "== systemd units"
for u in mana.service mana-restart.path mana-restart.service mana-backup.service mana-backup.timer; do
  install -m 644 "$HERE/$u" /etc/systemd/system/$u
done
systemctl daemon-reload
systemctl enable --now mana-restart.path mana-backup.timer
if [[ -x /srv/mana/node/bin/node && -f /srv/mana/app/apps/server/src/main.ts ]]; then
  systemctl enable mana.service && systemctl restart mana.service
else
  systemctl enable mana.service   # starts on the first deploy (mana-restart.path)
fi

echo "== nginx and certificate"
if [[ ! -f /etc/letsencrypt/live/$DOMAIN/fullchain.pem ]]; then
  install -m 644 "$HERE/nginx-http.conf" "$SITE"
  ln -sf "$SITE" /etc/nginx/sites-enabled/$DOMAIN
  nginx -t && systemctl reload nginx
  certbot certonly --webroot -w /usr/share/nginx -d "$DOMAIN" --non-interactive --agree-tos --keep-until-expiring
fi
install -m 644 "$HERE/nginx.conf" "$SITE"
ln -sf "$SITE" /etc/nginx/sites-enabled/$DOMAIN
nginx -t && systemctl reload nginx

echo "== done"
systemctl --no-pager --lines=0 status mana.service mana-restart.path mana-backup.timer || true
echo "Deploys from medusa: deploy/code/deploy.sh (no sudo needed)."
