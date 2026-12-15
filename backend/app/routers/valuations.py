"""Valuations and 4-quadrant matrix routers."""

from __future__ import annotations

import json
from datetime import date, timedelta

from fastapi import APIRouter, HTTPException, Query

from ..config import INSTRUMENT_MAP, INSTRUMENTS
from ..db import get_connection
from ..queries.market_data import load_annual_valuations, load_latest_price
from ..services.analytics import (
    compute_annual_yield_gaps,
    compute_drawdown_52w,
    compute_fear_forward_returns,
    compute_forward_valuation,
    compute_metric_stats,
    compute_yield_gap,
    resolve_baseline_stat,
    select_completed_window,
    standardize_sentiment,
)

router = APIRouter(prefix="/api", tags=["valuations"])


@router.get("/indices/{symbol}/valuations")
def get_index_valuations(
    symbol: str,
    years: int = Query(default=20, ge=5, le=20),
) -> dict:
    sym = symbol.upper()
    if sym not in INSTRUMENT_MAP:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {symbol}")

    inst = INSTRUMENT_MAP[sym]
    current_year = date.today().year
    conn = get_connection()
    try:
        annual_rows = load_annual_valuations(conn, sym)
        window = select_completed_window(annual_rows, current_year=current_year, years=years)

        daily_rows = [
            dict(r)
            for r in conn.execute(
                """
                SELECT trade_date, per_ttm, pbr, per_forward, per_forward_alt, per_forward_meta, source
                FROM daily_valuations
                WHERE symbol = ?
                ORDER BY trade_date DESC
                LIMIT 260
                """,
                (sym,),
            ).fetchall()
        ]
        daily_rows.reverse()
        latest_val = daily_rows[-1] if daily_rows else None
        fwd_meta = None
        if latest_val and latest_val.get("per_forward_meta"):
            try:
                fwd_meta = json.loads(latest_val["per_forward_meta"])
            except Exception:
                fwd_meta = None
        latest_price = load_latest_price(conn, sym)

        live_per = float(latest_val["per_ttm"]) if (latest_val and latest_val["per_ttm"] is not None) else None
        live_pbr = float(latest_val["pbr"]) if (latest_val and latest_val["pbr"] is not None) else None
        per_stats = compute_metric_stats(
            [r["per_ttm"] for r in window if r["per_ttm"] is not None],
            live_per,
        )
        pbr_stats = compute_metric_stats(
            [r["pbr"] for r in window if r["pbr"] is not None],
            live_pbr,
        )
        # Keep forward-PER baseline anchored to the canonical 10Y completed window (matches /overview & /matrix)
        window_10y = select_completed_window(annual_rows, current_year=current_year, years=10)
        per_stats_10y = compute_metric_stats(
            [r["per_ttm"] for r in window_10y if r["per_ttm"] is not None],
            live_per,
        )

        us10y_rows = conn.execute(
            "SELECT trade_date, value FROM macro_series WHERE indicator_key = 'US10Y' ORDER BY trade_date ASC"
        ).fetchall()
        us10y_map = {r["trade_date"]: float(r["value"]) for r in us10y_rows}
        latest_us10y = float(us10y_rows[-1]["value"]) if us10y_rows else None

        yield_gap = compute_yield_gap(per_stats["live"], latest_us10y) if sym == "SPX" else None
        annual_yield_gap = compute_annual_yield_gaps(window, us10y_map, per_stats["live"], latest_us10y)

        if inst.sentiment_key == "CNN_FG":
            sent_rows = conn.execute(
                """
                SELECT trade_date, value FROM sentiment_series
                WHERE indicator = 'CNN_FG' AND source = 'cnn_api'
                ORDER BY trade_date ASC
                """
            ).fetchall()
        else:
            sent_rows = conn.execute(
                "SELECT trade_date, value FROM sentiment_series WHERE indicator = ? ORDER BY trade_date ASC",
                (inst.sentiment_key,),
            ).fetchall()
        sent_map = {r["trade_date"]: float(r["value"]) for r in sent_rows}
        min_dd_start = (date.today() - timedelta(days=400)).isoformat()
        price_start = min(sent_rows[0]["trade_date"], min_dd_start) if sent_rows else min_dd_start
        all_prices = [
            (r["trade_date"], float(r["close"]))
            for r in conn.execute(
                "SELECT trade_date, close FROM daily_prices WHERE symbol = ? AND trade_date >= ? ORDER BY trade_date ASC",
                (sym, price_start),
            ).fetchall()
        ]
        fear_backtest = compute_fear_forward_returns(all_prices, sent_map, inst.sentiment_key)
        dd52 = compute_drawdown_52w(all_prices[-270:])

        per_fwd = (
            round(float(latest_val["per_forward"]), 2)
            if (latest_val and latest_val.get("per_forward") is not None)
            else None
        )
        per_fwd_alt = (
            round(float(latest_val["per_forward_alt"]), 2)
            if (latest_val and latest_val.get("per_forward_alt") is not None)
            else None
        )
        ex_semi_raw = fwd_meta.get("ex_semi_per") if isinstance(fwd_meta, dict) else None
        per_fwd_ex_semi = round(float(ex_semi_raw), 2) if ex_semi_raw is not None else None

        return {
            "symbol": inst.symbol,
            "name": inst.name,
            "korean_name": inst.korean_name,
            "market": inst.market,
            "etf_proxy": inst.etf_proxy,
            "per_methodology": inst.per_methodology,
            "price_as_of_date": latest_price["trade_date"] if latest_price else None,
            "valuation_as_of_date": latest_val["trade_date"] if latest_val else None,
            "valuation_source": latest_val["source"] if latest_val else None,
            "per_forward": per_fwd,
            "per_forward_alt": per_fwd_alt,
            "per_forward_ex_semi": per_fwd_ex_semi,
            "per_forward_meta": fwd_meta,
            "per_forward_analysis": compute_forward_valuation(per_fwd, per_stats_10y, latest_us10y),
            "per_forward_alt_analysis": compute_forward_valuation(per_fwd_alt, per_stats_10y, latest_us10y),
            "per_forward_ex_semi_analysis": compute_forward_valuation(per_fwd_ex_semi, per_stats_10y, latest_us10y),
            **dd52,
            "window_years": years,
            "actual_years": len(window),
            "annual": window,
            "daily_history": daily_rows,
            "per": per_stats,
            "pbr": pbr_stats,
            "yield_gap": yield_gap,
            "annual_yield_gap": annual_yield_gap,
            "fear_backtest": fear_backtest,
        }
    finally:
        conn.close()


@router.get("/matrix")
def get_valuation_matrix(
    metric: str = Query(default="per", pattern="^(per|pbr)$"),
    window: int | None = Query(default=None),
    baseline: str | None = Query(default=None, pattern="^(median_5y|median_10y|ewma_10y|mean_10y|mean_5y)$"),
) -> dict:
    if window is not None and window not in (5, 10):
        raise HTTPException(status_code=422, detail="window must be 5 or 10")
    current_year = date.today().year
    if baseline is not None:
        eff_baseline = baseline
    elif window == 5:
        eff_baseline = "mean_5y"
    elif window == 10:
        eff_baseline = "mean_10y"
    else:
        eff_baseline = "ewma_10y"
    eff_window = 5 if eff_baseline in ("median_5y", "mean_5y") else 10

    conn = get_connection()
    try:
        sent_latest: dict[str, tuple[float | None, float | None]] = {}
        for ind in ("CNN_FG", "VKOSPI"):
            row = conn.execute(
                "SELECT value FROM sentiment_series WHERE indicator = ? ORDER BY trade_date DESC LIMIT 1",
                (ind,),
            ).fetchone()
            raw = float(row["value"]) if row else None
            sent_latest[ind] = (raw, standardize_sentiment(ind, raw))

        points = []
        for inst in INSTRUMENTS:
            annual_rows = [
                dict(r)
                for r in conn.execute(
                    "SELECT year, per_ttm, pbr FROM annual_valuations WHERE symbol = ? ORDER BY year ASC",
                    (inst.symbol,),
                ).fetchall()
            ]
            win_rows = select_completed_window(annual_rows, current_year=current_year, years=10)
            latest_val = conn.execute(
                "SELECT per_ttm, pbr FROM daily_valuations WHERE symbol = ? ORDER BY trade_date DESC LIMIT 1",
                (inst.symbol,),
            ).fetchone()
            col = "per_ttm" if metric == "per" else "pbr"
            live_v = float(latest_val[col]) if (latest_val and latest_val[col] is not None) else None
            stats = compute_metric_stats([r[col] for r in win_rows if r[col] is not None], live_v)

            raw_sent, std_sent = sent_latest[inst.sentiment_key]
            ref_val, gap_pct = resolve_baseline_stat(stats, eff_baseline)
            points.append(
                {
                    "symbol": inst.symbol,
                    "name": inst.name,
                    "market": inst.market,
                    "sentiment_key": inst.sentiment_key,
                    "sentiment_raw": raw_sent,
                    "sentiment_standardized": std_sent,
                    "live": stats["live"],
                    "avg": ref_val,
                    "ref": ref_val,
                    "gap_pct": gap_pct,
                    "z_score": stats["z_score_10y"],
                    "percentile": stats["percentile_10y"],
                }
            )

        return {"metric": metric, "window": eff_window, "baseline": eff_baseline, "points": points}
    finally:
        conn.close()
