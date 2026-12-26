#!/usr/bin/env bash
# Deploy the current checkout to https://mana.devinhoward.ca (code.devinhoward.ca). Run on medusa:
#   deploy/code/deploy.sh            build, upload, restart
#   deploy/code/deploy.sh --setup    only upload deploy/code to ~/mana-deploy (then run setup.sh there)
#
# Builds the client for BASE_PATH=/, makes a production-only install (no dev dependencies) in a
# staging folder, and rsyncs it with Node 24 to /srv/mana on code. Touching RELEASE makes
# mana-restart.path restart the server. No root needed: /srv/mana/{app,node} belong to the deploy user.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/../.." && pwd)
REMOTE=${MANA_REMOTE:-jeeves@code.devinhoward.ca}
SSH=(ssh -4 -p 314 -o BatchMode=yes)
RSYNC=(rsync -az --delete -e "ssh -4 -p 314 -o BatchMode=yes")
STAGE=${MANA_STAGE:-${TMPDIR:-/tmp}/mana-release}
NODE_DIR=$(dirname "$(dirname "$(readlink -f "$(command -v node)")")")

"${RSYNC[@]}" "$REPO/deploy/code/" "$REMOTE:mana-deploy/"
[[ ${1:-} == --setup ]] && { echo "Uploaded. On code: sudo bash ~/mana-deploy/setup.sh"; exit 0; }

cd "$REPO"
[[ -z $(git status --porcelain -- apps packages package.json package-lock.json) ]] ||
  { echo "Uncommitted changes in the app; commit first so RELEASE names what's deployed." >&2; exit 1; }
REV=$(git rev-parse --short HEAD)
BRANCH=$(git rev-parse --abbrev-ref HEAD)
echo "== deploying $BRANCH @ $REV"

echo "== build (BASE_PATH=/)"
rm -rf "$STAGE" && mkdir -p "$STAGE"
BASE_PATH=/ npx vite build apps/client --outDir "$STAGE/public" --emptyOutDir --logLevel warn

echo "== production install"
mkdir -p "$STAGE/app/apps/client" "$STAGE/app/apps/server"
cp package.json package-lock.json "$STAGE/app/"
cp -r packages "$STAGE/app/"
rm -rf "$STAGE"/app/packages/*/{node_modules,test}
cp apps/client/package.json "$STAGE/app/apps/client/"   # the workspace must exist for npm ci
cp -r apps/server/package.json apps/server/src "$STAGE/app/apps/server/"
mv "$STAGE/public" "$STAGE/app/apps/server/public"
(cd "$STAGE/app" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error)
printf '%s %s %s\n' "$REV" "$BRANCH" "$(date -u +%FT%TZ)" > "$STAGE/app/RELEASE.new"

echo "== upload"
"${RSYNC[@]}" "$NODE_DIR/" "$REMOTE:/srv/mana/node/"
"${RSYNC[@]}" --exclude RELEASE "$STAGE/app/" "$REMOTE:/srv/mana/app/"
"${SSH[@]}" "$REMOTE" 'cat /srv/mana/app/RELEASE.new > /srv/mana/app/RELEASE'

echo "== check"
for i in $(seq 1 20); do
  sleep 1
  if "${SSH[@]}" "$REMOTE" 'curl -fsS -o /dev/null http://127.0.0.1:8787/' 2>/dev/null; then
    echo "Live: https://mana.devinhoward.ca/ ($REV)"; exit 0
  fi
done
echo "Server didn't answer on :8787. On code: journalctl -u mana -n 50" >&2; exit 1
