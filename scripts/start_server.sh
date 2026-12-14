#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${PROJECT_DIR}"
mkdir -p logs

if [[ -f logs/server.pid ]]; then
  old_pid="$(cat logs/server.pid)"
  if kill -0 "${old_pid}" 2>/dev/null; then
    kill "${old_pid}" 2>/dev/null || true
    sleep 0.5
  fi
fi

setsid "${PROJECT_DIR}/.venv/bin/python" -m uvicorn backend.app.main:app \
  --host 127.0.0.1 --port 8000 \
  </dev/null >>logs/server.log 2>&1 &
echo $! > logs/server.pid
echo "Started ValueTemp server (PID $(cat logs/server.pid)) at http://127.0.0.1:8000"
