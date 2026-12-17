"""On-demand individual stock search & analysis router (in-memory TTL cache + SQLite macro overlay join)."""

from __future__ import annotations

from datetime import date, timedelta

from fastapi import APIRouter, HTTPException, Query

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
            "currency_mode": "KRW" if use_krw else "NATIVE",
            "sector": raw["sector"],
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
            "annual": raw["annual"],
        }
    finally:
        conn.close()
