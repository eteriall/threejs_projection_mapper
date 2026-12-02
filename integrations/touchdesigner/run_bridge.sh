#!/usr/bin/env bash
set -euo pipefail

BRIDGE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$BRIDGE_DIR/../.." && pwd)"
if [ ! -x "$PROJECT_DIR/venv/bin/python" ]; then
  echo "Project venv is missing. Install integrations/touchdesigner/requirements.txt first." >&2
  exit 1
fi
exec "$PROJECT_DIR/venv/bin/python" -u "$BRIDGE_DIR/ndi_bridge.py"
