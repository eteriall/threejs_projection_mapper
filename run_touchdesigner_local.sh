#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [ ! -f .env ]; then
  echo ".env not found. Create it from .env.example first." >&2
  exit 1
fi

if [ ! -x venv/bin/python ]; then
  echo "Project venv is missing. Create it and install backend and TouchDesigner requirements first." >&2
  exit 1
fi

NODE_BIN="/opt/homebrew/opt/node@26/bin"
if [ ! -x "$NODE_BIN/node" ]; then
  echo "Node 26 was not found at $NODE_BIN/node." >&2
  exit 1
fi

set -a
source .env
set +a

export PATH="$NODE_BIN:$PATH"
export POSTGRES_PORT=5437
export DB_PORT=5437
export BACKEND_PORT=8004
export FRONTEND_PORT=3004

source venv/bin/activate

export DB_HOST=127.0.0.1
export TOUCHDESIGNER_WEBRTC_ORIGIN=http://127.0.0.1:9985
export CSRF_TRUSTED_ORIGINS="${CSRF_TRUSTED_ORIGINS},http://localhost:3004,http://127.0.0.1:3004"

# Replace listeners on this workflow's ports before starting a fresh instance.
python - <<'PYPORTS'
import os
import signal
import socket
import subprocess
import time

ports = (3004, 8004, 9985, 9986, 9987)
pids = set()
for port in ports:
    result = subprocess.run(
        ["lsof", "-nP", f"-tiTCP:{port}", "-sTCP:LISTEN"],
        capture_output=True, text=True, check=False,
    )
    if result.returncode not in (0, 1):
        raise SystemExit(result.stderr)
    for value in result.stdout.split():
        pids.add(int(value))
for pid in sorted(pids):
    print(f"Stopping previous listener (PID {pid}).", flush=True)
    try:
        os.kill(pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
for attempt in range(50):
    alive = set()
    for pid in pids:
        try:
            os.kill(pid, 0)
            alive.add(pid)
        except ProcessLookupError:
            pass
    pids = alive
    if not pids:
        break
    time.sleep(0.1)
for pid in pids:
    try:
        os.kill(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
sockets = []
try:
    for port in ports:
        listener = socket.socket()
        sockets.append(listener)
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            listener.bind(("0.0.0.0", port))
        except OSError as error:
            raise SystemExit(f"Could not release port {port}: {error}")
finally:
    for listener in sockets:
        listener.close()
PYPORTS

# Give each service a process group so cleanup also stops npm/gunicorn children.
set -m
SERVICE_PIDS=()
cleanup() {
  # Stop every service process group started by this launcher.
  trap '' INT TERM
  for pid in "${SERVICE_PIDS[@]}"; do
    kill -TERM -- "-$pid" 2>/dev/null || true
  done
  for pid in "${SERVICE_PIDS[@]}"; do
    wait "$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --wait --wait-timeout 60 mapping-postgres

# Check the published host connection, not only the container health check.
python - <<'PYDB'
import os
import psycopg

with psycopg.connect(dbname=os.environ["DB_NAME"], user=os.environ["DB_USER"],
                     password=os.environ["DB_PASSWORD"], host=os.environ["DB_HOST"],
                     port=os.environ["DB_PORT"], connect_timeout=5) as connection:
    connection.execute("SELECT 1")
PYDB

echo "Starting mapping at http://127.0.0.1:${FRONTEND_PORT} (API: ${BACKEND_PORT}, Postgres: ${POSTGRES_PORT})."
echo "Presenter: http://127.0.0.1:9987; projector pages: http://127.0.0.1:9986/projector/{1,2,3}."
./backend/run_local_backend.sh &
SERVICE_PIDS+=("$!")
./frontend/run_local_frontend.sh &
SERVICE_PIDS+=("$!")
bash ./integrations/touchdesigner/run_bridge.sh &
SERVICE_PIDS+=("$!")
bash ./integrations/touchdesigner/run_presenter.sh &
SERVICE_PIDS+=("$!")

while :; do
  for pid in "${SERVICE_PIDS[@]}"; do
    if ! kill -0 "$pid" 2>/dev/null; then
      status=0
      wait "$pid" || status=$?
      echo "Mapping service $pid exited (status $status); stopping the other services." >&2
      if [ "$status" -eq 0 ]; then status=1; fi
      exit "$status"
    fi
  done
  sleep 1
done
