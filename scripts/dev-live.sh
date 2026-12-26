#!/usr/bin/env bash
# Point the dev server (https://medusa.devinhoward.ca/mana/) at a committed ref, e.g. the top of
# the PR stack:   scripts/dev-live.sh my-branch
# The dev server runs from its own worktree (~/mana-live), so edits in progress in ~/mana never
# reach the page (Vite would hot-reload them mid-edit). Reinstalls if the lockfile changed.
set -euo pipefail
REF=${1:?usage: dev-live.sh <ref>}
LIVE=${MANA_LIVE:-$HOME/mana-live}
REPO=$(cd "$(dirname "$0")/.." && pwd)
before=$(git -C "$LIVE" rev-parse HEAD:package-lock.json 2>/dev/null || echo none)
git -C "$LIVE" checkout -q --detach "$(git -C "$REPO" rev-parse "$REF")"
after=$(git -C "$LIVE" rev-parse HEAD:package-lock.json)
[[ $before == "$after" ]] || (cd "$LIVE" && npm ci --no-audit --no-fund --loglevel=error)
systemctl --user restart mana-dev
echo "dev server: $(git -C "$LIVE" log --oneline -1)"
