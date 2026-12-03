#!/usr/bin/env bash
set -euo pipefail
# Drain stdin quickly so the hook pipe never blocks, then warm the incremental
# scan cache in the background without slowing down turn completion.
cat >/dev/null || true
if [ -n "${PLUGIN_DATA:-}" ]; then
  STATE_PATH="${PLUGIN_DATA}/scan-state.json"
else
  STATE_PATH="${HOME}/.cache/gemini-usage-stats/scan-state.json"
fi
nohup python3 -I "./scripts/scan_transcripts.py" --state "${STATE_PATH}" >/dev/null 2>&1 &
printf '{"decision":"allow"}\n'
