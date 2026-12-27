#!/usr/bin/env bash
# Cost-formula pipeline on all cores. See docs/sops/.
#   scripts/costs.sh skirmish <outdir> [pool] [seed]   equal-mana skirmishes (pool: generated fighters, to price keywords)
#   scripts/costs.sh fit <outdir> [pool] [seed] [--write]   fit the formula (--write updates packages/sim/src/cost-formula.json)
#   scripts/costs.sh chimera <outdir> [count] [seed] [formula.json]   random Chimera factions against the real four
#   scripts/costs.sh chimera-fit <outdir>              which features predict a Chimera winning
set -euo pipefail
cd "$(dirname "$0")/.."
cmd=${1:?command}; out=${2:?output dir}; mkdir -p "$out"
jobs=${JOBS:-$(nproc)}
case $cmd in
  skirmish)
    pool=${3:-0}; seed=${4:-1}
    for k in $(seq 0 $((jobs - 1))); do
      npm run -s sim -- --mode costs --pool "$pool" --seed "$seed" --shard "$k/$jobs" --out "$out/skirmish-$k.jsonl" &
    done
    wait ;;
  fit)
    pool=${3:-0}; seed=${4:-1}; shift $(( $# < 4 ? $# : 4 ))
    npm run -s sim -- --mode costs-fit --pool "$pool" --seed "$seed" --in "$(ls "$out"/skirmish-*.jsonl | paste -sd,)" "$@" ;;
  chimera)
    count=${3:-100}; seed=${4:-1}; formula=${5:+--formula $5}
    for k in $(seq 0 $((jobs - 1))); do
      npm run -s sim -- --mode chimera --games "$count" --seed "$seed" --shard "$k/$jobs" --out "$out/chimera-$k.jsonl" $formula &
    done
    wait ;;
  chimera-fit)
    npm run -s sim -- --mode chimera-fit --in "$(ls "$out"/chimera-*.jsonl | paste -sd,)" ;;
  *) echo "unknown command $cmd" >&2; exit 1 ;;
esac
