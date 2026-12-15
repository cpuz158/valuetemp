#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${PROJECT_DIR}"
mkdir -p logs

if [[ -f logs/server.pid ]]; then
  old_pid="$(cat logs/server.pid)"
  if kill -0 "${old_pid}" 2>/dev/null; then
    kill "${old_pid}" 2>/dev/null || true
    for _ in 1 2 3 4 5 6; do
      kill -0 "${old_pid}" 2>/dev/null || break
      sleep 0.25
    done
  fi
fi

nohup setsid "${PROJECT_DIR}/.venv/bin/python" -m uvicorn backend.app.main:app \
  --host 127.0.0.1 --port 8000 \
  </dev/null >>logs/server.log 2>&1 &
new_pid=$!
echo "${new_pid}" > logs/server.pid
sleep 1.2
if ! kill -0 "${new_pid}" 2>/dev/null; then
  echo "ERROR: ValueTemp server failed to start; check logs/server.log" >&2
  tail -n 20 logs/server.log >&2
  exit 1
fi
echo "Started ValueTemp server (PID ${new_pid}) at http://127.0.0.1:8000"
