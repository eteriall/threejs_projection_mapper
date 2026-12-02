#!/usr/bin/env bash
set -euo pipefail
PRESENTER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec "$PRESENTER_DIR/../../venv/bin/python" -u "$PRESENTER_DIR/presentation_server.py"
