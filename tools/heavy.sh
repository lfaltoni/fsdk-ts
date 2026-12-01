#!/usr/bin/env bash
# heavy.sh LABEL -- CMD [ARGS...]: run a full test suite under the host-wide heavy-run lock (one heavy job at a
# time on the shared dev host; heavy-run on PATH), or run CMD directly when that lock doesn't apply:
#   - heavy-run isn't installed (CI, other machines), or CI is set, or HEAVY_RUN_SKIP=1;
#   - this call is already inside a heavy-run job (HEAVY_RUN_WRAPPED, or an ancestor pid holds the lock): a nested
#     heavy-run would wait on its own parent's lock forever.
# Env: HEAVY_RUN_BIN (default heavy-run; tests point it at a stub), HEAVY_RUN_LOCK (as heavy-run).
# Same script in foundation-sdk and fsdk-ts (tools/heavy.sh). Test: tests/test_heavy_run_wiring.py /
# src/__tests__/heavyRunWiring.test.ts.
set -uo pipefail
[[ $# -ge 3 && ${2:-} == -- ]] || { echo "usage: heavy.sh LABEL -- CMD [ARGS...]" >&2; exit 2; }
label=$1; shift 2
hr=${HEAVY_RUN_BIN:-heavy-run}
if [[ -n ${CI:-} || ${HEAVY_RUN_SKIP:-} == 1 || -n ${HEAVY_RUN_WRAPPED:-} ]] || ! command -v "$hr" >/dev/null 2>&1; then
  exec "$@"
fi
holder=${HEAVY_RUN_LOCK:-$HOME/.cache/heavy-run.lock}.holder
if [[ -s $holder ]] && read -r hp _ <"$holder" && [[ $hp =~ ^[0-9]+$ ]]; then
  p=$$
  while [[ -n $p && $p -gt 1 ]]; do
    [[ $p == "$hp" ]] && exec "$@"
    p=$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ')
  done
fi
export HEAVY_RUN_WRAPPED=1
exec "$hr" --label "$label" -- "$@"
