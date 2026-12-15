"""DCA (Dollar-Cost Averaging) and fear/valuation-boosted backtest API router."""

from __future__ import annotations

from datetime import date, timedelta

from fastapi import APIRouter, HTTPException, Query

from ..config import INSTRUMENT_MAP
from ..db import get_connection
from ..services.analytics import (
    align_series_locf,
    compute_eps_anchors,
    compute_metric_stats,
    range_to_start_date,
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
        price_rows = conn.execute(
            "SELECT trade_date, close FROM daily_prices WHERE symbol = ? AND trade_date >= ? ORDER BY trade_date ASC",
            (sym, eff_start),
        ).fetchall()
        dates = [r["trade_date"] for r in price_rows]
        native_prices = [float(r["close"]) for r in price_rows]

        if not dates:
            raise HTTPException(status_code=404, detail=f"No price data for {sym} in range {range}")

        sent_rows = conn.execute(
            "SELECT trade_date, value FROM sentiment_series WHERE indicator = ? AND trade_date >= ? ORDER BY trade_date ASC",
            (inst.sentiment_key, sec_start),
        ).fetchall()
        sent_map = {r["trade_date"]: float(r["value"]) for r in sent_rows}
        aligned_sent = align_series_locf(dates, sent_map, max_carry_days=7)

        fx_values: list[float | None] = [None] * len(dates)
        if krw_applied:
            fx_rows = conn.execute(
                "SELECT trade_date, value FROM macro_series WHERE indicator_key = 'USDKRW' AND trade_date >= ? ORDER BY trade_date ASC",
                (sec_start,),
            ).fetchall()
            fx_map = {r["trade_date"]: float(r["value"]) for r in fx_rows}
            aligned_fx = align_series_locf(dates, fx_map, max_carry_days=7)
            fx_values = [pt["value"] for pt in aligned_fx]

        annual_rows = [
            dict(r)
            for r in conn.execute(
                "SELECT year, as_of_date, close_price, per_ttm, pbr FROM annual_valuations WHERE symbol = ? ORDER BY year ASC",
                (sym,),
            ).fetchall()
        ]
        latest_val_row = conn.execute(
            "SELECT per_ttm FROM daily_valuations WHERE symbol = ? ORDER BY trade_date DESC LIMIT 1",
            (sym,),
        ).fetchone()
        live_per = float(latest_val_row["per_ttm"]) if (latest_val_row and latest_val_row["per_ttm"] is not None) else None
        per_vals = [float(r["per_ttm"]) for r in annual_rows if r.get("per_ttm") is not None]
        per_stats = compute_metric_stats(per_vals, live=live_per)
        ref_key_map = {
            "median_5y": "median_5y",
            "median_10y": "median_10y",
            "ewma_10y": "ewma_10y",
            "mean_10y": "avg_10y",
        }
        ref_per_mult = per_stats.get(ref_key_map[baseline]) or per_stats.get("avg_10y")
        eps_anchors = compute_eps_anchors(
            annual_rows,
            dates[-1],
            native_prices[-1],
            live_per,
        )

        daily_points: list[dict] = []
        for i, dt in enumerate(dates):
            nat_px = native_prices[i]
            fx = fx_values[i]
            eff_px = (nat_px * fx) if (krw_applied and fx and fx > 0) else nat_px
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
