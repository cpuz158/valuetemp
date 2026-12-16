"""Read-only SQLite API for Macro Economic Releases, Upcoming KST Calendar, and Cached Fed Briefings."""

from __future__ import annotations

import json
import sqlite3
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter

from ..config import GEMINI_MODEL
from ..db import get_connection
from ..providers.macro_fed import FED_BOARD_MEMBERS

router = APIRouter(prefix="/api", tags=["macro-fed"])

_KST = timezone(timedelta(hours=9))


def _today_kst() -> date:
    return datetime.now(_KST).date()


def _load_econ_series(conn: sqlite3.Connection, series_id: str) -> list[tuple[str, float]]:
    rows = conn.execute(
        "SELECT obs_date, value FROM econ_series WHERE series_id = ? ORDER BY obs_date ASC",
        (series_id,),
    ).fetchall()
    return [(r["obs_date"], float(r["value"])) for r in rows]


def compute_yoy_mom_stats(rows: list[tuple[str, float]], limit_months: int = 48) -> dict:
    by_dt = {d: v for d, v in rows}
    yoy_series: list[dict] = []
    mom_series: list[dict] = []
    for i, (d, v) in enumerate(rows):
        if len(d) >= 10:
            prev_yr = f"{int(d[:4]) - 1}{d[4:]}"
            if prev_yr in by_dt and by_dt[prev_yr] > 0:
                yoy = round(((v / by_dt[prev_yr]) - 1.0) * 100.0, 2)
                yoy_series.append({"date": d, "value": yoy})
        if i > 0 and rows[i - 1][1] > 0:
            mom = round(((v / rows[i - 1][1]) - 1.0) * 100.0, 2)
            mom_series.append({"date": d, "value": mom})
    ann3 = None
    if len(rows) >= 4 and rows[-4][1] > 0:
        ann3 = round(((rows[-1][1] / rows[-4][1]) ** 4 - 1.0) * 100.0, 2)
    return {
        "latest_date": rows[-1][0] if rows else None,
        "latest_yoy": yoy_series[-1]["value"] if yoy_series else None,
        "prev_yoy": yoy_series[-2]["value"] if len(yoy_series) >= 2 else None,
        "latest_mom": mom_series[-1]["value"] if mom_series else None,
        "ann_3m": ann3,
        "yoy_series": yoy_series[-limit_months:],
    }


def _compute_latest_yoy(rows: list[tuple[str, float]]) -> dict:
    st = compute_yoy_mom_stats(rows, limit_months=6)
    return {
        "latest_date": st["latest_date"],
        "latest_yoy": st["latest_yoy"],
        "prev_yoy": st["prev_yoy"],
    }


def get_macro_smart_alert(conn: sqlite3.Connection, today_kst: date | None = None) -> dict | None:
    """Return a concise badge payload for the main header '거시·연준' button when an event is imminent or fresh."""
    ref_today = today_kst or _today_kst()
    # 1. Imminent US macro/FOMC release within 7 days (KST)
    max_iso = (ref_today + timedelta(days=7)).isoformat()
    row = conn.execute(
        """
        SELECT category, kst_date, kst_label, title_ko
        FROM econ_calendar
        WHERE region = 'US' AND kst_date >= ? AND kst_date <= ?
        ORDER BY kst_date ASC, CASE category WHEN 'FOMC' THEN 0 WHEN 'CPI' THEN 1 WHEN 'PCE' THEN 2 ELSE 3 END
        LIMIT 1
        """,
        (ref_today.isoformat(), max_iso),
    ).fetchone()
    if row:
        d_day = (date.fromisoformat(row["kst_date"]) - ref_today).days
        d_txt = "오늘" if d_day == 0 else f"D-{d_day}"
        return {
            "kind": "calendar",
            "category": row["category"],
            "label": f"{row['category']} {d_txt}",
            "detail": f"{row['title_ko']} · {row['kst_label']}",
            "date": row["kst_date"],
            "d_day": d_day,
        }

    # 2. Fresh policy-relevant FOMC/Fed item published within last 2 days
    recent_cutoff = (ref_today - timedelta(days=2)).isoformat()
    fed_row = conn.execute(
        """
        SELECT kind, published_at, speaker_ko, title_ko
        FROM fed_communications
        WHERE is_policy_relevant = 1 AND published_at >= ?
        ORDER BY published_at DESC
        LIMIT 1
        """,
        (recent_cutoff,),
    ).fetchone()
    if fed_row:
        return {
            "kind": "fed",
            "category": "FOMC" if fed_row["kind"] == "fomc" else "FED",
            "label": "FOMC 새 발표" if fed_row["kind"] == "fomc" else "연준 새 발언",
            "detail": f"{fed_row['speaker_ko']} · {fed_row['title_ko']}",
            "date": fed_row["published_at"],
            "d_day": 0,
        }
    return None


@router.get("/macro-fed")
def get_macro_fed_briefing() -> dict:
    """Serve pre-synced FRED economic releases, KST release calendar, and SQLite-cached Fed summaries."""
    conn = get_connection()
    try:
        today_kst = _today_kst()

        cpi = compute_yoy_mom_stats(_load_econ_series(conn, "CPIAUCSL"))
        core_cpi = compute_yoy_mom_stats(_load_econ_series(conn, "CPILFESL"))
        ppi = compute_yoy_mom_stats(_load_econ_series(conn, "PPIFIS"))
        core_pce = compute_yoy_mom_stats(_load_econ_series(conn, "PCEPILFE"))

        unrate_rows = _load_econ_series(conn, "UNRATE")
        unrate = {
            "latest_date": unrate_rows[-1][0] if unrate_rows else None,
            "latest": unrate_rows[-1][1] if unrate_rows else None,
            "prev": unrate_rows[-2][1] if len(unrate_rows) >= 2 else None,
            "series": [{"date": d, "value": v} for d, v in unrate_rows[-48:]],
        }

        payems_rows = _load_econ_series(conn, "PAYEMS")
        nfp_chg = [
            {"date": payems_rows[i][0], "value": round(payems_rows[i][1] - payems_rows[i - 1][1], 1)}
            for i in range(1, len(payems_rows))
        ]
        nfp = {
            "latest_date": nfp_chg[-1]["date"] if nfp_chg else None,
            "latest_k": nfp_chg[-1]["value"] if nfp_chg else None,
            "prev_k": nfp_chg[-2]["value"] if len(nfp_chg) >= 2 else None,
            "avg_3m_k": round(sum(x["value"] for x in nfp_chg[-3:]) / 3.0, 1) if len(nfp_chg) >= 3 else None,
            "series": nfp_chg[-36:],
        }

        icsa_rows = _load_econ_series(conn, "ICSA")
        icsa = {
            "latest_date": icsa_rows[-1][0] if icsa_rows else None,
            "latest": int(round(icsa_rows[-1][1])) if icsa_rows else None,
            "prev": int(round(icsa_rows[-2][1])) if len(icsa_rows) >= 2 else None,
            "avg_4w": int(round(sum(v for _, v in icsa_rows[-4:]) / 4.0)) if len(icsa_rows) >= 4 else None,
        }

        fed_row = conn.execute(
            "SELECT value FROM macro_series WHERE indicator_key = 'FEDFUNDS' ORDER BY trade_date DESC LIMIT 1"
        ).fetchone()
        fed_upper = round(float(fed_row["value"]), 2) if fed_row else None
        real_rate = (
            round(fed_upper - core_pce["latest_yoy"], 2)
            if (fed_upper is not None and core_pce["latest_yoy"] is not None)
            else None
        )

        cpi_breakdown = [
            {
                "key": "shelter",
                "label": "주거비 (집세·임대료)",
                "note": "CPI 비중이 가장 크고 천천히 움직입니다",
                **_compute_latest_yoy(_load_econ_series(conn, "CUSR0000SAH1")),
            },
            {
                "key": "energy",
                "label": "에너지 (유가·전기)",
                "note": "국제유가 변동이 가장 빠르게 반영됩니다",
                **_compute_latest_yoy(_load_econ_series(conn, "CPIENGSL")),
            },
            {
                "key": "services",
                "label": "근원 서비스 (외식·의료 등)",
                "note": "임금과 직결돼 연준이 특히 민감하게 봅니다",
                **_compute_latest_yoy(_load_econ_series(conn, "CUSR0000SASLE")),
            },
        ]

        # Calendar with live KST d_day and previous reading attached
        prev_reading_by_cat = {
            "CPI": f"직전 {cpi['latest_yoy']:.2f}%" if cpi["latest_yoy"] is not None else None,
            "PPI": f"직전 {ppi['latest_yoy']:.2f}%" if ppi["latest_yoy"] is not None else None,
            "PCE": f"직전 {core_pce['latest_yoy']:.2f}%" if core_pce["latest_yoy"] is not None else None,
            "NFP": f"실업률 {unrate['latest']:.1f}%" if unrate["latest"] is not None else None,
            "FOMC": f"직전 {fed_upper:.2f}% (상단)" if fed_upper is not None else None,
            "BOK": "한은 공식 공고 기준",
        }
        cal_min = (today_kst - timedelta(days=14)).isoformat()
        cal_rows = conn.execute(
            """
            SELECT event_key, category, region, us_date, kst_date, kst_label,
                   title_ko, note, has_sep, source_url
            FROM econ_calendar
            WHERE kst_date >= ?
            ORDER BY kst_date ASC, category ASC
            """,
            (cal_min,),
        ).fetchall()
        calendar_out = []
        for r in cal_rows:
            d_day = (date.fromisoformat(r["kst_date"]) - today_kst).days
            calendar_out.append(
                {
                    "event_key": r["event_key"],
                    "category": r["category"],
                    "region": r["region"],
                    "us_date": r["us_date"],
                    "date": r["kst_date"],
                    "kst_label": r["kst_label"],
                    "d_day": d_day,
                    "title_ko": r["title_ko"],
                    "note": r["note"],
                    "has_sep": bool(r["has_sep"]),
                    "prev_reading": prev_reading_by_cat.get(r["category"]),
                    "source_url": r["source_url"],
                }
            )

        fed_rows = conn.execute(
            """
            SELECT guid, kind, published_at, speaker_en, speaker_ko, role_ko,
                   stance, stance_ko, title_en, title_ko, summary_ko,
                   stock_positive_ko, stock_negative_ko, tone, is_policy_relevant,
                   diff_from_prev_json, url, model_used, fetched_at
            FROM fed_communications
            ORDER BY published_at DESC, fetched_at DESC
            LIMIT 24
            """
        ).fetchall()
        fed_feed = []
        models_seen = set()
        for r in fed_rows:
            models_seen.add(r["model_used"])
            diff_list = None
            if r["diff_from_prev_json"]:
                try:
                    diff_list = json.loads(r["diff_from_prev_json"])
                except Exception:
                    diff_list = None
            fed_feed.append(
                {
                    "guid": r["guid"],
                    "kind": r["kind"],
                    "published_at": r["published_at"],
                    "speaker_en": r["speaker_en"],
                    "speaker_ko": r["speaker_ko"],
                    "role_ko": r["role_ko"],
                    "stance": r["stance"],
                    "stance_ko": r["stance_ko"],
                    "title_en": r["title_en"],
                    "title_ko": r["title_ko"],
                    "summary_ko": r["summary_ko"],
                    "stock_positive_ko": r["stock_positive_ko"],
                    "stock_negative_ko": r["stock_negative_ko"],
                    "tone": r["tone"],
                    "is_policy_relevant": bool(r["is_policy_relevant"]),
                    "diff_from_prev": diff_list,
                    "url": r["url"],
                    "model_used": r["model_used"],
                }
            )

        active_model = next((m for m in models_seen if m != "rule-fallback"), None) or (
            "rule-fallback" if models_seen else GEMINI_MODEL.removeprefix("models/")
        )

        return {
            "as_of": today_kst.isoformat(),
            "gemini_model": active_model,
            "has_data": bool(cpi["latest_yoy"] is not None or fed_feed or calendar_out),
            "smart_alert": get_macro_smart_alert(conn, today_kst),
            "macro": {
                "cpi": cpi,
                "core_cpi": core_cpi,
                "ppi": ppi,
                "core_pce": core_pce,
                "unrate": unrate,
                "nfp": nfp,
                "icsa": icsa,
                "fed_rate_upper": fed_upper,
                "real_policy_rate": real_rate,
                "cpi_breakdown": cpi_breakdown,
            },
            "calendar": calendar_out,
            "fed_board": list(FED_BOARD_MEMBERS),
            "fed_feed": fed_feed,
        }
    finally:
        conn.close()
