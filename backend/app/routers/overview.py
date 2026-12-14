"""Overview router: 6 indices, 2 sentiment indicators, 6 macro indicators, yield gap, sync status."""

from __future__ import annotations

import json
from datetime import date, timedelta

from fastapi import APIRouter

from ..config import INSTRUMENTS, MACRO_INDICATORS
from ..db import get_connection
from ..services.analytics import (
    compute_drawdown_52w,
    compute_forward_valuation,
    compute_macro_summary,
    compute_metric_stats,
    compute_yield_gap,
    select_completed_window,
    standardize_sentiment,
)

router = APIRouter(prefix="/api", tags=["overview"])


def _load_index_snapshot(conn, symbol: str, current_year: int, us10y_val: float | None = None) -> dict:
    prices = conn.execute(
        "SELECT trade_date, close FROM daily_prices WHERE symbol = ? ORDER BY trade_date DESC LIMIT 270",
        (symbol,),
    ).fetchall()
    latest_close = float(prices[0]["close"]) if prices else None
    price_as_of = prices[0]["trade_date"] if prices else None
    change_1d_pct = None
    if len(prices) >= 2 and float(prices[1]["close"]) > 0:
        change_1d_pct = round(
            ((float(prices[0]["close"]) - float(prices[1]["close"])) / float(prices[1]["close"])) * 100.0,
            2,
        )
    asc_prices = [(r["trade_date"], float(r["close"])) for r in reversed(prices)]
    dd52 = compute_drawdown_52w(asc_prices)

    latest_val = conn.execute(
        """
        SELECT trade_date, per_ttm, pbr, per_forward, per_forward_alt, per_forward_meta, source
        FROM daily_valuations
        WHERE symbol = ?
        ORDER BY trade_date DESC
        LIMIT 1
        """,
        (symbol,),
    ).fetchone()

    fwd_meta = None
    if latest_val and latest_val["per_forward_meta"]:
        try:
            fwd_meta = json.loads(latest_val["per_forward_meta"])
        except Exception:
            fwd_meta = None

    annual_rows = [
        dict(r)
        for r in conn.execute(
            """
            SELECT year, as_of_date, close_price, per_ttm, pbr, source, source_url, is_verified
            FROM annual_valuations
            WHERE symbol = ?
            ORDER BY year ASC
            """,
            (symbol,),
        ).fetchall()
    ]
    window = select_completed_window(annual_rows, current_year=current_year, years=10)
    per_stats = compute_metric_stats(
        [r["per_ttm"] for r in window if r["per_ttm"] is not None],
        float(latest_val["per_ttm"]) if (latest_val and latest_val["per_ttm"] is not None) else None,
    )
    pbr_stats = compute_metric_stats(
        [r["pbr"] for r in window if r["pbr"] is not None],
        float(latest_val["pbr"]) if (latest_val and latest_val["pbr"] is not None) else None,
    )

    per_fwd = (
        round(float(latest_val["per_forward"]), 2)
        if (latest_val and latest_val["per_forward"] is not None)
        else None
    )
    per_fwd_alt = (
        round(float(latest_val["per_forward_alt"]), 2)
        if (latest_val and latest_val["per_forward_alt"] is not None)
        else None
    )
    per_fwd_ex_semi = (
        round(float(fwd_meta["ex_semi_per"]), 2)
        if (isinstance(fwd_meta, dict) and fwd_meta.get("ex_semi_per") is not None)
        else None
    )

    return {
        "latest_close": latest_close,
        "change_1d_pct": change_1d_pct,
        "price_as_of_date": price_as_of,
        "valuation_as_of_date": latest_val["trade_date"] if latest_val else None,
        "valuation_source": latest_val["source"] if latest_val else None,
        "per_forward": per_fwd,
        "per_forward_alt": per_fwd_alt,
        "per_forward_ex_semi": per_fwd_ex_semi,
        "per_forward_meta": fwd_meta,
        "per_forward_analysis": compute_forward_valuation(per_fwd, per_stats, us10y_val),
        "per_forward_alt_analysis": compute_forward_valuation(per_fwd_alt, per_stats, us10y_val),
        "per_forward_ex_semi_analysis": compute_forward_valuation(per_fwd_ex_semi, per_stats, us10y_val),
        **dd52,
        "per": per_stats,
        "pbr": pbr_stats,
    }


@router.get("/overview")
def get_overview() -> dict:
    conn = get_connection()
    try:
        current_year = date.today().year
        macro_cutoff = (date.today() - timedelta(days=3652)).isoformat()

        macro_out = []
        us10y_val: float | None = None
        for spec in MACRO_INDICATORS:
            rows = conn.execute(
                """
                SELECT trade_date, value
                FROM macro_series
                WHERE indicator_key = ? AND trade_date >= ?
                ORDER BY trade_date ASC
                """,
                (spec.key, macro_cutoff),
            ).fetchall()
            pts = [(r["trade_date"], float(r["value"])) for r in rows]
            summary = compute_macro_summary(pts)
            if spec.key == "US10Y":
                us10y_val = summary["latest_value"]
            macro_out.append(
                {
                    "key": spec.key,
                    "name": spec.name,
                    "korean_name": spec.korean_name,
                    "unit": spec.unit,
                    "category": spec.category,
                    "description": spec.description,
                    **summary,
                }
            )

        indices_out = []
        spx_per: float | None = None
        for inst in INSTRUMENTS:
            snap = _load_index_snapshot(conn, inst.symbol, current_year, us10y_val)
            if inst.symbol == "SPX":
                spx_per = snap["per"]["live"]
            indices_out.append(
                {
                    "symbol": inst.symbol,
                    "name": inst.name,
                    "korean_name": inst.korean_name,
                    "market": inst.market,
                    "currency": inst.currency,
                    "etf_proxy": inst.etf_proxy,
                    "sentiment_key": inst.sentiment_key,
                    "per_methodology": inst.per_methodology,
                    **snap,
                }
            )

        sentiment_out = {}
        for ind in ("CNN_FG", "VKOSPI"):
            rows = conn.execute(
                """
                SELECT trade_date, value, label, source
                FROM sentiment_series
                WHERE indicator = ?
                ORDER BY trade_date DESC
                LIMIT 2
                """,
                (ind,),
            ).fetchall()
            if rows:
                val = float(rows[0]["value"])
                prev = float(rows[1]["value"]) if len(rows) >= 2 else None
                sentiment_out[ind] = {
                    "indicator": ind,
                    "trade_date": rows[0]["trade_date"],
                    "value": round(val, 2),
                    "change_1d": round(val - prev, 2) if prev is not None else None,
                    "label": rows[0]["label"],
                    "source": rows[0]["source"],
                    "standardized": standardize_sentiment(ind, val),
                }
            else:
                sentiment_out[ind] = None

        last_syncs = {}
        for m in ("all", "kr", "us", "macro"):
            row = conn.execute(
                """
                SELECT id, job_name, market, trigger_source, started_at, finished_at, status, rows_upserted, error_message
                FROM sync_runs
                WHERE market = ?
                ORDER BY id DESC
                LIMIT 1
                """,
                (m,),
            ).fetchone()
            if row:
                last_syncs[m] = dict(row)

        return {
            "indices": indices_out,
            "sentiment": sentiment_out,
            "macro": macro_out,
            "yield_gap": compute_yield_gap(spx_per, us10y_val),
            "last_syncs": last_syncs,
        }
    finally:
        conn.close()
