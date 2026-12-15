"""On-demand individual stock search & analysis router (in-memory TTL cache + SQLite macro/benchmark join)."""

from __future__ import annotations

from datetime import date, timedelta

from fastapi import APIRouter, HTTPException, Query

from ..config import INSTRUMENT_MAP
from ..db import get_connection
from ..providers.stocks import STOCK_CACHE_TTL_SEC, StockNotFoundError, fetch_stock_raw, search_stocks
from ..queries.market_data import load_usdkrw_map
from ..queries.overlays import load_multi_overlays, resolve_overlay_keys
from ..services.analytics import align_series_locf

router = APIRouter(prefix="/api/stocks", tags=["stocks"])

RANGE_DAYS = {"1Y": 365, "3Y": 3 * 365, "5Y": 5 * 365}


@router.get("/search")
def api_search_stocks(
    q: str = Query(..., min_length=1, max_length=40),
    limit: int = Query(default=8, ge=1, le=15),
) -> dict:
    return search_stocks(q, limit=limit)


@router.get("/{ticker}")
def api_get_stock(
    ticker: str,
    range: str = Query(default="5Y", pattern="^(1Y|3Y|5Y)$"),
    overlay: str = Query(default="none"),
    benchmark: bool = Query(default=False),
    currency: str = Query(default="NATIVE", pattern="^(NATIVE|KRW)$"),
) -> dict:
    try:
        raw, from_cache, cache_age = fetch_stock_raw(ticker)
    except ValueError as exc:
        status = 404 if isinstance(exc, StockNotFoundError) else 422
        raise HTTPException(status_code=status, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="외부 종목 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.") from exc

    history = raw.get("history") or []
    if not history:
        raise HTTPException(status_code=404, detail=f"종목 '{ticker}'의 주가 이력이 없습니다.")

    end_dt = date.fromisoformat(history[-1]["date"])
    cutoff = (end_dt - timedelta(days=RANGE_DAYS[range])).isoformat()
    sliced = [h for h in history if h["date"] >= cutoff]
    if len(sliced) < 2:
        sliced = history[-min(len(history), 252) :]

    dates = [h["date"] for h in sliced]
    native_prices = [float(h["close"]) for h in sliced]

    use_krw = currency == "KRW" and raw["currency"] == "USD"
    overlay_keys = resolve_overlay_keys(overlay, raw["sentiment_key"])

    conn = get_connection()
    try:
        sec_start = (date.fromisoformat(dates[0]) - timedelta(days=30)).isoformat()
        prices = list(native_prices)
        fx_values: list[float | None] | None = None
        fx_latest: float | None = None
        display_currency = raw["currency"]
        display_price = raw["price"]
        display_target = raw["target_price"]

        if use_krw:
            fx_map = load_usdkrw_map(conn, sec_start)
            if fx_map:
                aligned_fx = align_series_locf(dates, fx_map, max_carry_days=14)
                fx_values = [item["value"] for item in aligned_fx]
                fx_latest = fx_map[max(fx_map.keys())]
                fallback_fx = next((v for v in reversed(fx_values) if v is not None and v > 0), fx_latest)
                prices = [
                    round(p * (fx if (fx is not None and fx > 0) else fallback_fx), 2)
                    if ((fx is not None and fx > 0) or (fallback_fx is not None and fallback_fx > 0))
                    else None
                    for p, fx in zip(native_prices, fx_values)
                ]
                display_currency = "KRW"
                if fx_latest and display_price is not None:
                    display_price = round(display_price * fx_latest, 0)
                if fx_latest and display_target is not None:
                    display_target = round(display_target * fx_latest, 0)
            else:
                use_krw = False

        # Overlay macro / sentiment series from local SQLite
        overlays: list[dict] = []
        if overlay_keys:
            overlays, _has_ov = load_multi_overlays(
                conn,
                keys=overlay_keys,
                dates=dates,
                sec_start=sec_start,
                eff_end=dates[-1],
                ref_prices=prices,
            )

        # Optional benchmark Base=100 relative performance comparison
        benchmark_payload: dict | None = None
        if benchmark:
            bench_sym = raw["benchmark_symbol"]
            bench_inst = INSTRUMENT_MAP.get(bench_sym)
            bench_rows = conn.execute(
                "SELECT trade_date, close FROM daily_prices WHERE symbol = ? AND trade_date >= ? ORDER BY trade_date ASC",
                (bench_sym, sec_start),
            ).fetchall()
            bench_map = {r["trade_date"]: float(r["close"]) for r in bench_rows}
            if bench_map:
                aligned_b = align_series_locf(dates, bench_map, max_carry_days=10)
                b_vals = [item["value"] for item in aligned_b]
                if use_krw and bench_inst and bench_inst.currency == "USD" and fx_values:
                    fallback_fx = next((v for v in reversed(fx_values) if v is not None and v > 0), fx_latest)
                    b_vals = [
                        round(bv * (fx if (fx is not None and fx > 0) else fallback_fx), 2)
                        if (bv is not None and ((fx is not None and fx > 0) or (fallback_fx is not None and fallback_fx > 0)))
                        else None
                        for bv, fx in zip(b_vals, fx_values)
                    ]
                first_idx = next(
                    (i for i, (sv, bv) in enumerate(zip(prices, b_vals)) if sv and sv > 0 and bv and bv > 0),
                    None,
                )
                if first_idx is not None:
                    s0 = prices[first_idx]
                    b0 = b_vals[first_idx]
                    stock_idx = [round((sv / s0) * 100.0, 2) if sv and sv > 0 else None for sv in prices]
                    bench_idx = [round((bv / b0) * 100.0, 2) if bv and bv > 0 else None for bv in b_vals]
                    s_last = next((v for v in reversed(stock_idx) if v is not None), 100.0)
                    b_last = next((v for v in reversed(bench_idx) if v is not None), 100.0)
                    s_ret = round(s_last - 100.0, 1)
                    b_ret = round(b_last - 100.0, 1)
                    benchmark_payload = {
                        "symbol": bench_sym,
                        "name": bench_inst.name if bench_inst else bench_sym,
                        "stock_indexed": stock_idx,
                        "bench_indexed": bench_idx,
                        "stock_return_pct": s_ret,
                        "bench_return_pct": b_ret,
                        "alpha_pp": round(s_ret - b_ret, 1),
                    }

        upside_pct = (
            round(((raw["target_price"] - raw["price"]) / raw["price"]) * 100.0, 1)
            if (raw["target_price"] is not None and raw["price"] and raw["price"] > 0)
            else None
        )

        return {
            "ticker": raw["ticker"],
            "name": raw["name"],
            "market": raw["market"],
            "exchange": raw["exchange"],
            "currency": display_currency,
            "native_currency": raw["currency"],
            "currency_mode": "KRW" if use_krw else "NATIVE",
            "sector": raw["sector"],
            "benchmark_symbol": raw["benchmark_symbol"],
            "sentiment_key": raw["sentiment_key"],
            "source_label": raw["source_label"],
            "cached": from_cache,
            "cache_age_sec": cache_age,
            "cache_ttl_sec": STOCK_CACHE_TTL_SEC,
            "range": range,
            "price": display_price,
            "native_price": raw["price"],
            "change_1d_pct": raw["change_1d_pct"],
            "market_cap_text": raw["market_cap_text"],
            "per_ttm": raw["per_ttm"],
            "per_forward": raw["per_forward"],
            "pbr": raw["pbr"],
            "target_price": display_target,
            "native_target_price": raw["target_price"],
            "target_upside_pct": upside_pct,
            "analyst_count": raw["analyst_count"],
            "dividend_yield_pct": raw["dividend_yield_pct"],
            "fx_latest": round(fx_latest, 2) if fx_latest else None,
            "dates": dates,
            "prices": prices,
            "native_prices": native_prices,
            "fx_values": fx_values,
            "overlays": overlays,
            "overlay": overlays[0] if overlays else None,
            "benchmark": benchmark_payload,
            "annual": raw["annual"],
        }
    finally:
        conn.close()
