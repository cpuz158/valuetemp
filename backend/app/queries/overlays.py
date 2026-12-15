"""Shared read-only queries for sentiment (CNN_FG/VKOSPI) and macro indicator overlays."""

from __future__ import annotations

import sqlite3
from fastapi import HTTPException

from ..config import MACRO_MAP
from ..services.analytics import align_series_locf, compute_pearson_correlation


def load_overlay_series(
    conn: sqlite3.Connection,
    overlay_key: str,
    sec_start: str,
    eff_end: str | None = None,
) -> tuple[dict, dict[str, float]]:
    if overlay_key in ("CNN_FG", "VKOSPI"):
        sql = "SELECT trade_date, value FROM sentiment_series WHERE indicator = ? AND trade_date >= ?"
        params: list = [overlay_key, sec_start]
        if eff_end:
            sql += " AND trade_date <= ?"
            params.append(eff_end)
        sql += " ORDER BY trade_date ASC"
        sec_rows = conn.execute(sql, params).fetchall()
        overlay_meta = {
            "key": overlay_key,
            "kind": "sentiment",
            "name": "CNN Fear & Greed" if overlay_key == "CNN_FG" else "VKOSPI",
            "unit": "pt",
            "fear_threshold": 25 if overlay_key == "CNN_FG" else 28,
            "greed_threshold": 75 if overlay_key == "CNN_FG" else 14,
        }
    elif overlay_key in MACRO_MAP:
        spec = MACRO_MAP[overlay_key]
        sql = "SELECT trade_date, value FROM macro_series WHERE indicator_key = ? AND trade_date >= ?"
        params = [overlay_key, sec_start]
        if eff_end:
            sql += " AND trade_date <= ?"
            params.append(eff_end)
        sql += " ORDER BY trade_date ASC"
        sec_rows = conn.execute(sql, params).fetchall()
        overlay_meta = {
            "key": spec.key,
            "kind": "macro",
            "name": spec.korean_name,
            "unit": spec.unit,
            "fear_threshold": None,
            "greed_threshold": None,
        }
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported overlay: {overlay_key}")

    return overlay_meta, {r["trade_date"]: float(r["value"]) for r in sec_rows}


def resolve_overlay_keys(overlay_param: str | None, default_sentiment_key: str) -> list[str]:
    if overlay_param is None or overlay_param == "":
        return [default_sentiment_key]
    raw_parts = [part.strip() for part in overlay_param.split(",") if part.strip()]
    if not raw_parts:
        return []
    keys: list[str] = []
    for part in raw_parts:
        low = part.lower()
        if low == "none":
            continue
        k = default_sentiment_key if low == "sentiment" else part.upper()
        if k not in keys:
            keys.append(k)
    return keys


def load_multi_overlays(
    conn: sqlite3.Connection,
    keys: list[str],
    dates: list[str],
    sec_start: str,
    eff_end: str | None = None,
    ref_prices: list[float | None] | None = None,
) -> tuple[list[dict], bool]:
    overlays_out: list[dict] = []
    for k in keys:
        meta, sec_map = load_overlay_series(conn, k, sec_start, eff_end)
        aligned = align_series_locf(dates, sec_map, max_carry_days=7)
        vals = [pt["value"] for pt in aligned]
        corr = compute_pearson_correlation(ref_prices, vals) if ref_prices is not None else None
        overlays_out.append(
            {
                **meta,
                "values": vals,
                "carried_forward": [pt["is_carried_forward"] for pt in aligned],
                "has_data": any(v is not None for v in vals),
                "correlation": corr,
            }
        )

    def _unit_family(u: str | None) -> str:
        s = (u or "").strip()
        return "pct" if s in ("%", "%p") else s

    families = {_unit_family(ov.get("unit")) for ov in overlays_out}
    same_unit = len(families) <= 1
    return overlays_out, same_unit
