#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PYTHON_BIN="${PROJECT_DIR}/.venv/bin/python"
LOG_DIR="${PROJECT_DIR}/logs"
mkdir -p "${LOG_DIR}"

MARKER_BEGIN="# >>> VALUETEMP_SCHEDULER_BEGIN >>>"
MARKER_END="# <<< VALUETEMP_SCHEDULER_END <<<"

if [[ ! -x "${PYTHON_BIN}" ]]; then
  echo "ERROR: ${PYTHON_BIN} not found. Create .venv first." >&2
  exit 1
fi

install_crontab() {
  local current
  current="$(crontab -l 2>/dev/null || true)"
  local cleaned
  cleaned="$(printf '%s\n' "${current}" | awk -v b="${MARKER_BEGIN}" -v e="${MARKER_END}" '
    $0 == b { skip=1; next }
    $0 == e { skip=0; next }
    !skip { print }
  ')"

  {
    printf '%s\n' "${cleaned}"
    cat <<EOF
${MARKER_BEGIN}
CRON_TZ=Asia/Seoul
10 16 * * 1-5 cd "${PROJECT_DIR}" && "${PYTHON_BIN}" -m backend.cli sync --market kr --trigger cron >> "${LOG_DIR}/cron_kr.log" 2>&1
30 7 * * 2-6 cd "${PROJECT_DIR}" && "${PYTHON_BIN}" -m backend.cli sync --market us --trigger cron >> "${LOG_DIR}/cron_us.log" 2>&1
${MARKER_END}
EOF
  } | crontab -
  echo "Installed ValueTemp crontab entries (KR 16:10 KST Mon-Fri, US+Macro 07:30 KST Tue-Sat)."
}

install_systemd_user() {
  local unit_dir="${HOME}/.config/systemd/user"
  mkdir -p "${unit_dir}"

  for job in kr us; do
    local market schedule
    if [[ "${job}" == "kr" ]]; then
      market="kr"
      schedule="Mon..Fri *-*-* 16:10:00 Asia/Seoul"
    else
      market="us"
      schedule="Tue..Sat *-*-* 07:30:00 Asia/Seoul"
    fi

    cat > "${unit_dir}/valuetemp-sync-${job}.service" <<EOF
[Unit]
Description=ValueTemp daily sync (${job})

[Service]
Type=oneshot
WorkingDirectory=${PROJECT_DIR}
ExecStart=${PYTHON_BIN} -m backend.cli sync --market ${market} --trigger cron
EOF

    cat > "${unit_dir}/valuetemp-sync-${job}.timer" <<EOF
[Unit]
Description=ValueTemp daily sync timer (${job})

[Timer]
OnCalendar=${schedule}
Persistent=true
Unit=valuetemp-sync-${job}.service

[Install]
WantedBy=timers.target
EOF
  done

  systemctl --user daemon-reload
  systemctl --user enable --now valuetemp-sync-kr.timer valuetemp-sync-us.timer
  echo "Installed systemd --user persistent timers (survives laptop sleep)."
}

if [[ "${1:-}" == "--cron" ]]; then
  install_crontab
elif command -v systemctl >/dev/null 2>&1 && systemctl --user status >/dev/null 2>&1; then
  install_systemd_user
else
  install_crontab
fi
