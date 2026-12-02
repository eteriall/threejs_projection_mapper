#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_DIR"
command -v ngrok >/dev/null || { echo "ngrok is required." >&2; exit 1; }
ngrok config check
BRIDGE_PID=""
cleanup() {
  if [[ -n "$BRIDGE_PID" ]]; then
    kill "$BRIDGE_PID" 2>/dev/null || true
    wait "$BRIDGE_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM

if ! curl -fsS http://127.0.0.1:9986/health >/dev/null 2>&1; then
  if curl -fsS http://127.0.0.1:9985/status >/dev/null 2>&1; then
    echo "An older NDI bridge is running. Restart it to enable port 9986, then run this command again." >&2
    exit 1
  fi
  bash integrations/touchdesigner/run_bridge.sh &
  BRIDGE_PID=$!
  READY=0
  for ((attempt=0; attempt<120; attempt++)); do
    if curl -fsS http://127.0.0.1:9986/health >/dev/null 2>&1; then READY=1; break; fi
    kill -0 "$BRIDGE_PID" 2>/dev/null || { echo "NDI bridge stopped." >&2; exit 1; }
    sleep 0.25
  done
  [[ "$READY" == 1 ]] || { echo "NDI bridge did not become ready." >&2; exit 1; }
fi
echo "LAN pages: http://$(ipconfig getifaddr en0):9986/projector/{1,2,3}"
echo "Public pages: append /projector/1, /projector/2 or /projector/3 to the ngrok HTTPS URL below."
ngrok http 9986 --log stdout
