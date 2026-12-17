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

RANGE_DAYS: dict[str, int | None] = {
    "3M": 92,
    "6M": 183,
    "1Y": 365,
    "3Y": 3 * 365,
    "5Y": 5 * 365,
    "10Y": 10 * 365,
    "ALL": None,
}


def _parse_benchmark_symbols(raw_param: str, legacy_flag: bool, default_sym: str) -> list[str]:
    clean = (raw_param or "").strip()
    if clean and clean.lower() != "none":
        requested = [s.strip().upper() for s in clean.split(",") if s.strip()]
        unknown = [s for s in requested if s not in INSTRUMENT_MAP]
        if unknown:
            raise HTTPException(status_code=400, detail=f"Unknown benchmark symbols: {', '.join(unknown)}")
        return list(dict.fromkeys(requested))
    if legacy_flag and default_sym in INSTRUMENT_MAP:
        return [default_sym]
    return []


@router.get("/search")
def api_search_stocks(
    q: str = Query(..., min_length=1, max_length=60),
    limit: int = Query(default=8, ge=1, le=15),
) -> dict:
    return search_stocks(q, limit=limit)


@router.get("/{ticker}")
def api_get_stock(
    ticker: str,
    range: str = Query(default="5Y", pattern="^(3M|6M|1Y|3Y|5Y|10Y|ALL)$"),
    overlay: str = Query(default="none"),
    benchmark: bool = Query(default=False),
    benchmarks: str = Query(default=""),
    currency: str = Query(default="NATIVE", pattern="^(NATIVE|KRW)$"),
) -> dict:
    try:
        raw, from_cache, cache_age = fetch_stock_raw(ticker)
    except ValueError as exc:
        status = 404 if isinstance(exc, StockNotFoundError) else 422
        raise HTTPException(status_code=status, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail="외부 종목 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.") from exc

    bench_syms = _parse_benchmark_symbols(benchmarks, benchmark, raw["benchmark_symbol"])

    history = raw.get("history") or []
    if not history:
        raise HTTPException(status_code=404, detail=f"종목 '{ticker}'의 주가 이력이 없습니다.")

    days = RANGE_DAYS[range]
    if days is None:
        sliced = list(history)
    else:
        end_dt = date.fromisoformat(history[-1]["date"])
        cutoff = (end_dt - timedelta(days=days)).isoformat()
        sliced = [h for h in history if h["date"] >= cutoff]
        if len(sliced) < 2:
            sliced = history[-min(len(history), 252) :]

    dates = [h["date"] for h in sliced]
    native_prices = [float(h["close"]) for h in sliced]

    stock_is_usd = raw["currency"] == "USD"
    any_usd_bench = any(INSTRUMENT_MAP[b].currency == "USD" for b in bench_syms)
    want_fx = currency == "KRW" and (stock_is_usd or any_usd_bench)
    use_krw_stock = currency == "KRW" and stock_is_usd
    overlay_keys = resolve_overlay_keys(overlay, raw["sentiment_key"])

    conn = get_connection()
    try:
        sec_start = (date.fromisoformat(dates[0]) - timedelta(days=30)).isoformat()
        prices = list(native_prices)
        fx_values: list[float | None] | None = None
        fx_latest: float | None = None
        fallback_fx: float | None = None
        display_currency = raw["currency"]
        display_price = raw["price"]
        display_target = raw["target_price"]

        if want_fx:
            fx_map = load_usdkrw_map(conn, sec_start)
            if fx_map:
                aligned_fx = align_series_locf(dates, fx_map, max_carry_days=14)
                fx_values = [item["value"] for item in aligned_fx]
                fx_latest = fx_map[max(fx_map.keys())]
                fallback_fx = next((v for v in reversed(fx_values) if v is not None and v > 0), fx_latest)
                if use_krw_stock:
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
                want_fx = False
                use_krw_stock = False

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

        # Multi-index Base=100 relative performance comparison (any subset of main 6 indices)
        benchmarks_payload: dict | None = None
        benchmark_payload: dict | None = None
        if bench_syms:
            raw_bench_series: dict[str, list[float | None]] = {}
            for b_sym in bench_syms:
                b_inst = INSTRUMENT_MAP[b_sym]
                b_rows = conn.execute(
                    "SELECT trade_date, close FROM daily_prices WHERE symbol = ? AND trade_date >= ? ORDER BY trade_date ASC",
                    (b_sym, sec_start),
                ).fetchall()
                b_map = {r["trade_date"]: float(r["close"]) for r in b_rows}
                if not b_map:
                    continue
                aligned_b = align_series_locf(dates, b_map, max_carry_days=10)
                b_vals: list[float | None] = [item["value"] for item in aligned_b]
                if want_fx and b_inst.currency == "USD" and fx_values:
                    b_vals = [
                        round(bv * (fx if (fx is not None and fx > 0) else fallback_fx), 2)
                        if (bv is not None and ((fx is not None and fx > 0) or (fallback_fx is not None and fallback_fx > 0)))
                        else None
                        for bv, fx in zip(b_vals, fx_values)
                    ]
                if any(v is not None and v > 0 for v in b_vals):
                    raw_bench_series[b_sym] = b_vals

            active_bench_syms = [s for s in bench_syms if s in raw_bench_series]
            if active_bench_syms:
                first_idx = next(
                    (
                        i
                        for i, sv in enumerate(prices)
                        if sv is not None
                        and sv > 0
                        and all(
                            raw_bench_series[s][i] is not None and raw_bench_series[s][i] > 0
                            for s in active_bench_syms
                        )
                    ),
                    None,
                )
                if first_idx is not None:
                    s0 = prices[first_idx]
                    stock_idx = [
                        round((sv / s0) * 100.0, 2) if (i >= first_idx and sv is not None and sv > 0) else None
                        for i, sv in enumerate(prices)
                    ]
                    s_last = next((v for v in reversed(stock_idx) if v is not None), 100.0)
                    s_ret = round(s_last - 100.0, 1)

                    items_out: list[dict] = []
                    for s in active_bench_syms:
                        b_inst = INSTRUMENT_MAP[s]
                        b_vals = raw_bench_series[s]
                        b0 = b_vals[first_idx]
                        b_idx = [
                            round((bv / b0) * 100.0, 2) if (i >= first_idx and bv is not None and bv > 0) else None
                            for i, bv in enumerate(b_vals)
                        ]
                        b_last = next((v for v in reversed(b_idx) if v is not None), 100.0)
                        b_ret = round(b_last - 100.0, 1)
                        items_out.append(
                            {
                                "symbol": s,
                                "name": b_inst.name,
                                "currency": "KRW" if (want_fx and b_inst.currency == "USD") else b_inst.currency,
                                "native_currency": b_inst.currency,
                                "base_value": b0,
                                "indexed": b_idx,
                                "return_pct": b_ret,
                                "alpha_pp": round(s_ret - b_ret, 1),
                            }
                        )

                    benchmarks_payload = {
                        "base_date": dates[first_idx],
                        "stock_base_value": s0,
                        "stock_indexed": stock_idx,
                        "stock_return_pct": s_ret,
                        "krw_applied": want_fx,
                        "items": items_out,
                    }
                    first_item = items_out[0]
                    benchmark_payload = {
                        "symbol": first_item["symbol"],
                        "name": first_item["name"],
                        "stock_indexed": stock_idx,
                        "bench_indexed": first_item["indexed"],
                        "stock_return_pct": s_ret,
                        "bench_return_pct": first_item["return_pct"],
                        "alpha_pp": first_item["alpha_pp"],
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
            "is_etf": bool(raw.get("is_etf", False)),
            "currency": display_currency,
            "native_currency": raw["currency"],
            "currency_mode": "KRW" if want_fx else "NATIVE",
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
            "benchmarks": benchmarks_payload,
            "annual": raw["annual"],
        }
    finally:
        conn.close()
