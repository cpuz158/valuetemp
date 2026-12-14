#!/usr/bin/env bash
set -euo pipefail

MARKER_BEGIN="# >>> VALUETEMP_SCHEDULER_BEGIN >>>"
MARKER_END="# <<< VALUETEMP_SCHEDULER_END <<<"

if command -v systemctl >/dev/null 2>&1 && systemctl --user status >/dev/null 2>&1; then
  systemctl --user disable --now valuetemp-sync-kr.timer valuetemp-sync-us.timer 2>/dev/null || true
  rm -f "${HOME}/.config/systemd/user/valuetemp-sync-kr."{service,timer}
  rm -f "${HOME}/.config/systemd/user/valuetemp-sync-us."{service,timer}
  systemctl --user daemon-reload 2>/dev/null || true
fi

if command -v crontab >/dev/null 2>&1; then
  current="$(crontab -l 2>/dev/null || true)"
  if [[ -n "${current}" ]]; then
    printf '%s\n' "${current}" | awk -v b="${MARKER_BEGIN}" -v e="${MARKER_END}" '
      $0 == b { skip=1; next }
      $0 == e { skip=0; next }
      !skip { print }
    ' | crontab -
  fi
fi

echo "Removed ValueTemp scheduled jobs."
