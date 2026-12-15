"""Shared read-only queries for daily prices, annual/daily valuations, anchors, and USDKRW."""

from __future__ import annotations

import json
import sqlite3

from ..services.analytics import compute_bps_anchors, compute_eps_anchors


def load_annual_valuations(conn: sqlite3.Connection, symbol: str) -> list[dict]:
    rows = conn.execute(
        """
        SELECT year, as_of_date, close_price, per_ttm, pbr, source, source_url, is_verified
        FROM annual_valuations
        WHERE symbol = ?
        ORDER BY year ASC
        """,
        (symbol,),
    ).fetchall()
    return [dict(r) for r in rows]


def load_latest_price(conn: sqlite3.Connection, symbol: str) -> dict | None:
    row = conn.execute(
        "SELECT trade_date, close FROM daily_prices WHERE symbol = ? ORDER BY trade_date DESC LIMIT 1",
        (symbol,),
    ).fetchone()
    return {"trade_date": row["trade_date"], "close": float(row["close"])} if row else None


def load_latest_valuation(conn: sqlite3.Connection, symbol: str) -> dict | None:
    row = conn.execute(
        """
        SELECT trade_date, per_ttm, pbr, per_forward, per_forward_alt, per_forward_meta, source
        FROM daily_valuations
        WHERE symbol = ?
        ORDER BY trade_date DESC
        LIMIT 1
        """,
        (symbol,),
    ).fetchone()
    if not row:
        return None
    d = dict(row)
    raw_meta = d.get("per_forward_meta")
    if isinstance(raw_meta, str) and raw_meta:
        try:
            d["per_forward_meta_obj"] = json.loads(raw_meta)
        except Exception:
            d["per_forward_meta_obj"] = None
    else:
        d["per_forward_meta_obj"] = raw_meta if isinstance(raw_meta, dict) else None
    return d


def load_price_series(
    conn: sqlite3.Connection,
    symbol: str,
    start_date: str,
    end_date: str | None = None,
) -> tuple[list[str], list[float]]:
    sql = "SELECT trade_date, close FROM daily_prices WHERE symbol = ? AND trade_date >= ?"
    params: list = [symbol, start_date]
    if end_date:
        sql += " AND trade_date <= ?"
        params.append(end_date)
    sql += " ORDER BY trade_date ASC"
    rows = conn.execute(sql, params).fetchall()
    return [r["trade_date"] for r in rows], [float(r["close"]) for r in rows]


def load_valuation_anchors(
    conn: sqlite3.Connection,
    symbol: str,
) -> tuple[list[dict], list[dict], list[dict]]:
    """Return (annual_rows, eps_anchors, bps_anchors) for a symbol."""
    annual_rows = load_annual_valuations(conn, symbol)
    latest_p = load_latest_price(conn, symbol)
    latest_v = load_latest_valuation(conn, symbol)
    live_per = float(latest_v["per_ttm"]) if (latest_v and latest_v.get("per_ttm") is not None) else None
    live_pbr = float(latest_v["pbr"]) if (latest_v and latest_v.get("pbr") is not None) else None
    eps_anchors = compute_eps_anchors(
        annual_rows,
        latest_p["trade_date"] if latest_p else None,
        latest_p["close"] if latest_p else None,
        live_per,
    )
    bps_anchors = compute_bps_anchors(
        annual_rows,
        latest_p["trade_date"] if latest_p else None,
        latest_p["close"] if latest_p else None,
        live_pbr,
    )
    return annual_rows, eps_anchors, bps_anchors


def load_usdkrw_map(
    conn: sqlite3.Connection,
    sec_start: str,
    eff_end: str | None = None,
) -> dict[str, float]:
    sql = "SELECT trade_date, value FROM macro_series WHERE indicator_key = 'USDKRW' AND trade_date >= ?"
    params: list = [sec_start]
    if eff_end:
        sql += " AND trade_date <= ?"
        params.append(eff_end)
    sql += " ORDER BY trade_date ASC"
    rows = conn.execute(sql, params).fetchall()
    return {r["trade_date"]: float(r["value"]) for r in rows}


def lookup_usdkrw_on_or_before(conn: sqlite3.Connection, target_date: str) -> float | None:
    row = conn.execute(
        """
        SELECT value FROM macro_series
        WHERE indicator_key = 'USDKRW' AND trade_date <= ?
        ORDER BY trade_date DESC LIMIT 1
        """,
        (target_date,),
    ).fetchone()
    if row and row["value"] is not None:
        return float(row["value"])
    fallback = conn.execute(
        "SELECT value FROM macro_series WHERE indicator_key = 'USDKRW' ORDER BY trade_date ASC LIMIT 1"
    ).fetchone()
    return float(fallback["value"]) if fallback and fallback["value"] is not None else None


def compute_fx_summary(fx_values: list[float | None]) -> tuple[float | None, float | None, float | None]:
    valid_fx = [v for v in fx_values if v is not None and v > 0]
    if not valid_fx:
        return None, None, None
    fx_start = round(valid_fx[0], 1)
    fx_end = round(valid_fx[-1], 1)
    fx_chg = round(((valid_fx[-1] - valid_fx[0]) / valid_fx[0]) * 100.0, 1) if len(valid_fx) >= 2 else 0.0
    return fx_start, fx_end, fx_chg
