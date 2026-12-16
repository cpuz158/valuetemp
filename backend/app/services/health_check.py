"""Live pipeline health-check diagnostics (SQLite WAL, lock, freshness, Cloud Run readiness)."""

from __future__ import annotations

import os
from datetime import date
from pathlib import Path

from ..config import DB_PATH, INSTRUMENTS, MACRO_INDICATORS
from ..db import get_connection, utc_now_iso
from .cloud_ops import GCP_PROJECT, GCS_BUCKET, is_token_env_pinned


def run_pipeline_health_check(is_locked: bool, db_path: Path | None = None) -> dict:
    """Run 5-point live pipeline diagnostics and return structured status payload."""
    path = db_path or DB_PATH
    conn = get_connection(path)
    try:
        checks = []
        today = date.today()

        # 1. SQLite integrity & WAL mode
        integrity = conn.execute("PRAGMA quick_check").fetchone()[0]
        journal = conn.execute("PRAGMA journal_mode").fetchone()[0]
        db_mb = round(path.stat().st_size / (1024 * 1024), 2) if path.exists() else 0.0
        checks.append(
            {
                "key": "sqlite_integrity",
                "title": "SQLite WAL 무결성",
                "status": "ok" if integrity == "ok" else "err",
                "summary": f"{integrity.upper()} · {journal.upper()} · {db_mb} MB",
                "detail": "단일 파일 SQLite DB 구조와 WAL 모드가 정상입니다.",
            }
        )

        # 2. Writer lock status
        checks.append(
            {
                "key": "writer_lock",
                "title": "파이프라인 락 상태",
                "status": "warn" if is_locked else "ok",
                "summary": "실행 중 (Lock Held)" if is_locked else "대기 중 (Idle)",
                "detail": "단일 라이터 락(sync_writer.lock)으로 중복 쓰기를 차단합니다.",
            }
        )

        # 3. Equity indices freshness (6 indices)
        price_rows = {
            r["symbol"]: (r["last_date"], r["cnt"])
            for r in conn.execute(
                "SELECT symbol, MAX(trade_date) AS last_date, COUNT(*) AS cnt FROM daily_prices GROUP BY symbol"
            ).fetchall()
        }
        val_rows = {
            r["symbol"]: (r["last_date"], r["per_forward"])
            for r in conn.execute(
                """
                SELECT dv.symbol, dv.trade_date AS last_date, dv.per_forward
                FROM daily_valuations dv
                INNER JOIN (
                    SELECT symbol, MAX(trade_date) AS mx FROM daily_valuations GROUP BY symbol
                ) m ON dv.symbol = m.symbol AND dv.trade_date = m.mx
                """
            ).fetchall()
        }
        stale_indices = []
        missing_fwd = []
        idx_details = []
        for inst in INSTRUMENTS:
            last_dt, cnt = price_rows.get(inst.symbol, (None, 0))
            _, fwd_val = val_rows.get(inst.symbol, (None, None))
            age = (today - date.fromisoformat(last_dt)).days if last_dt else 999
            if age > 5:
                stale_indices.append(f"{inst.symbol}({last_dt or '없음'})")
            if fwd_val is None:
                missing_fwd.append(inst.symbol)
            idx_details.append(f"{inst.symbol} {last_dt or '—'} ({cnt:,}행)")
        checks.append(
            {
                "key": "equity_freshness",
                "title": "6개 지수 가격 · 선행 PER 최신성",
                "status": "ok" if (not stale_indices and not missing_fwd) else "warn",
                "summary": "6/6 최신 정상" if (not stale_indices and not missing_fwd) else f"점검 필요 ({len(stale_indices) + len(missing_fwd)}건)",
                "detail": " · ".join(idx_details) + (f" | 선행 PER 누락: {', '.join(missing_fwd)}" if missing_fwd else ""),
            }
        )

        # 4. Macro & Sentiment freshness
        macro_rows = {
            r["indicator_key"]: r["last_date"]
            for r in conn.execute(
                "SELECT indicator_key, MAX(trade_date) AS last_date FROM macro_series GROUP BY indicator_key"
            ).fetchall()
        }
        sent_rows = {
            r["indicator"]: r["last_date"]
            for r in conn.execute(
                "SELECT indicator, MAX(trade_date) AS last_date FROM sentiment_series GROUP BY indicator"
            ).fetchall()
        }
        stale_macro = []
        for spec in MACRO_INDICATORS:
            dt = macro_rows.get(spec.key)
            age = (today - date.fromisoformat(dt)).days if dt else 999
            if age > 7:
                stale_macro.append(f"{spec.key}({dt or '없음'})")
        for s_key in ("CNN_FG", "VKOSPI"):
            dt = sent_rows.get(s_key)
            age = (today - date.fromisoformat(dt)).days if dt else 999
            if age > 7:
                stale_macro.append(f"{s_key}({dt or '없음'})")
        checks.append(
            {
                "key": "macro_sentiment",
                "title": "심리(2종) · 매크로(7종) 최신성",
                "status": "ok" if not stale_macro else "warn",
                "summary": "9/9 최신 정상" if not stale_macro else f"지연 {len(stale_macro)}종",
                "detail": (
                    f"CNN F&G {sent_rows.get('CNN_FG', '—')} · VKOSPI {sent_rows.get('VKOSPI', '—')} · "
                    f"FEDFUNDS {macro_rows.get('FEDFUNDS', '—')} · WTI {macro_rows.get('WTI', '—')}"
                    + (f" | 지연: {', '.join(stale_macro)}" if stale_macro else "")
                ),
            }
        )

        # 5. Macro & Fed Briefing pipeline (econ_series, fed_communications, econ_calendar)
        econ_cnt = conn.execute("SELECT COUNT(DISTINCT series_id) FROM econ_series").fetchone()[0]
        fed_cnt = conn.execute("SELECT COUNT(*) FROM fed_communications").fetchone()[0]
        fed_ai_cnt = conn.execute("SELECT COUNT(*) FROM fed_communications WHERE model_used != 'rule-fallback'").fetchone()[0]
        cal_upcoming = conn.execute(
            "SELECT COUNT(*) FROM econ_calendar WHERE kst_date >= ?", (today.isoformat(),)
        ).fetchone()[0]
        mf_ok = econ_cnt >= 7 and fed_cnt >= 1 and cal_upcoming >= 1
        checks.append(
            {
                "key": "macro_fed_briefing",
                "title": "거시(물가·고용) · 연준 브리핑 · 발표 달력",
                "status": "ok" if mf_ok else "warn",
                "summary": f"지표 {econ_cnt}/10 · 연준 {fed_cnt}건(AI {fed_ai_cnt}) · 일정 {cal_upcoming}건",
                "detail": (
                    f"FRED 물가·고용 {econ_cnt}종, SQLite 캐시 연준 발언 {fed_cnt}건(Gemini 요약 {fed_ai_cnt}건), "
                    f"다가오는 발표 일정 {cal_upcoming}건"
                ),
            }
        )

        # 6. Cloud Run deployment readiness
        gcs_ok = bool(os.environ.get("VALUETEMP_GCS_BUCKET", GCS_BUCKET).strip())
        gcp_ok = bool(os.environ.get("VALUETEMP_GCP_PROJECT", GCP_PROJECT).strip())
        env_tok = is_token_env_pinned()
        ready_parts = [
            f"GCS 백업 {'연결됨' if gcs_ok else '미설정(로컬)'}",
            f"Cloud Scheduler API {'연결됨' if gcp_ok else '미설정(로컬)'}",
            f"토큰 {'환경변수 고정' if env_tok else '로컬 파일(.admin_token)'}",
        ]
        checks.append(
            {
                "key": "cloud_run_readiness",
                "title": "Cloud Run 배포 준비 상태",
                "status": "ok" if (gcs_ok and gcp_ok) else "info",
                "summary": "Cloud Run 연동 완료" if (gcs_ok and gcp_ok) else "로컬 모드 (배포 시 환경변수만 주입)",
                "detail": " · ".join(ready_parts),
            }
        )

        overall = "ok"
        if any(c["status"] == "err" for c in checks):
            overall = "err"
        elif any(c["status"] == "warn" for c in checks):
            overall = "warn"

        return {
            "checked_at": utc_now_iso(),
            "overall": overall,
            "checks": checks,
        }
    finally:
        conn.close()
