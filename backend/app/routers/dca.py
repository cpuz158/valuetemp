"""DCA (Dollar-Cost Averaging) and fear/valuation-boosted backtest API router."""

from __future__ import annotations

from datetime import date, timedelta

from fastapi import APIRouter, HTTPException, Query

from ..config import INSTRUMENT_MAP
from ..db import get_connection
from ..queries.market_data import (
    load_latest_valuation,
    load_price_series,
    load_usdkrw_map,
    load_valuation_anchors,
)
from ..queries.overlays import load_overlay_series
from ..services.analytics import (
    align_series_locf,
    compute_metric_stats,
    range_to_start_date,
    select_completed_window,
)
from ..services.dca import run_dca_simulation

router = APIRouter(prefix="/api", tags=["dca"])


@router.get("/dca/simulate")
def simulate_dca(
    symbol: str = Query(default="NDX"),
    range: str = Query(default="5Y", pattern="^(1Y|3Y|5Y|10Y)$"),
    monthly_amount: float = Query(default=100.0, ge=10.0, le=100000.0),
    boost_mult: float = Query(default=2.0, ge=1.0, le=5.0),
    trigger: str = Query(default="either", pattern="^(fear|valuation|either)$"),
    currency: str = Query(default="KRW", pattern="^(KRW|NATIVE)$"),
    baseline: str = Query(default="ewma_10y", pattern="^(median_5y|median_10y|ewma_10y|mean_10y)$"),
) -> dict:
    sym = symbol.upper()
    if sym not in INSTRUMENT_MAP:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {symbol}")

    inst = INSTRUMENT_MAP[sym]
    eff_start = range_to_start_date(range)
    sec_start = (date.fromisoformat(eff_start) - timedelta(days=14)).isoformat()
    krw_applied = currency == "KRW" and inst.currency == "USD"

    conn = get_connection()
    try:
        dates, native_prices = load_price_series(conn, sym, eff_start)
        if not dates:
            raise HTTPException(status_code=404, detail=f"No price data for {sym} in range {range}")

        _, sent_map = load_overlay_series(conn, inst.sentiment_key, sec_start)
        aligned_sent = align_series_locf(dates, sent_map, max_carry_days=7)

        fx_values: list[float | None] = [None] * len(dates)
        latest_fx: float | None = None
        if krw_applied:
            fx_map = load_usdkrw_map(conn, sec_start)
            if fx_map:
                aligned_fx = align_series_locf(dates, fx_map, max_carry_days=14)
                fx_values = [pt["value"] for pt in aligned_fx]
                latest_fx = fx_map[max(fx_map.keys())]
            else:
                krw_applied = False

        annual_rows, eps_anchors, _ = load_valuation_anchors(conn, sym)
        window_10y = select_completed_window(annual_rows, current_year=date.today().year, years=10)
        latest_val = load_latest_valuation(conn, sym)
        live_per = float(latest_val["per_ttm"]) if (latest_val and latest_val.get("per_ttm") is not None) else None
        per_vals = [float(r["per_ttm"]) for r in window_10y if r.get("per_ttm") is not None]
        per_stats = compute_metric_stats(per_vals, live=live_per)
        ref_key_map = {
            "median_5y": "median_5y",
            "median_10y": "median_10y",
            "ewma_10y": "ewma_10y",
            "mean_10y": "avg_10y",
        }
        ref_per_mult = per_stats.get(ref_key_map[baseline]) or per_stats.get("avg_10y")

        daily_points: list[dict] = []
        last_valid_fx = next((v for v in reversed(fx_values) if v is not None and v > 0), latest_fx)
        for i, dt in enumerate(dates):
            nat_px = native_prices[i]
            fx = fx_values[i]
            if krw_applied:
                eff_fx = fx if (fx is not None and fx > 0) else last_valid_fx
                eff_px = (nat_px * eff_fx) if (eff_fx and eff_fx > 0) else None
            else:
                eff_px = nat_px
            daily_points.append(
                {
                    "date": dt,
                    "native_price": nat_px,
                    "effective_price": eff_px,
                    "fx": fx,
                    "sentiment": aligned_sent[i]["value"],
                }
            )

        sim = run_dca_simulation(
            daily_points=daily_points,
            sentiment_key=inst.sentiment_key,
            eps_anchors=eps_anchors,
            ref_per_mult=ref_per_mult,
            monthly_amount=monthly_amount,
            boost_mult=boost_mult,
            trigger=trigger,
        )

        return {
            "symbol": inst.symbol,
            "name": inst.name,
            "market": inst.market,
            "sentiment_key": inst.sentiment_key,
            "range": range,
            "monthly_amount": monthly_amount,
            "boost_mult": boost_mult,
            "trigger": trigger,
            "baseline": baseline,
            "ref_per_mult": ref_per_mult,
            "currency_mode": "KRW" if krw_applied else "NATIVE",
            "currency_label": "만원" if (krw_applied or inst.currency == "KRW") else "만원(달러 수익률)",
            "unit_label": "KRW" if (krw_applied or inst.currency == "KRW") else "USD",
            **sim,
        }
    finally:
        conn.close()
