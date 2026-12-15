"""Time-series routers: index overlay (sentiment or macro), multi-index compare, and macro detail."""

from __future__ import annotations

from bisect import bisect_right
from datetime import date, timedelta

from fastapi import APIRouter, HTTPException, Query

from ..config import INSTRUMENT_MAP, MACRO_MAP
from ..db import get_connection
from ..queries.market_data import (
    compute_fx_summary,
    load_price_series,
    load_usdkrw_map,
    load_valuation_anchors,
    lookup_usdkrw_on_or_before,
)
from ..queries.overlays import load_multi_overlays, resolve_overlay_keys
from ..services.analytics import (
    align_series_locf,
    compute_max_drawdown,
    compute_pearson_correlation,
    interpolate_anchor_value,
    range_to_start_date,
)

router = APIRouter(prefix="/api", tags=["series"])

DATE_PATTERN = r"^\d{4}-\d{2}-\d{2}$"


def _resolve_date_bounds(range_code: str, start: str | None, end: str | None) -> tuple[str, str | None, str]:
    start_dt: date
    if start is not None:
        try:
            start_dt = date.fromisoformat(start)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid start date: {start}") from exc
        if start_dt < date(1970, 1, 1):
            raise HTTPException(status_code=422, detail=f"start date must be on or after 1970-01-01: {start}")
    else:
        start_dt = date.fromisoformat(range_to_start_date(range_code))

    end_dt: date | None = None
    if end is not None:
        try:
            end_dt = date.fromisoformat(end)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid end date: {end}") from exc
        if end_dt < start_dt:
            raise HTTPException(status_code=422, detail="end date must be on or after start date")

    sec_start = (start_dt - timedelta(days=14)).isoformat()
    return start_dt.isoformat(), (end_dt.isoformat() if end_dt else None), sec_start


@router.get("/snapshot")
def get_point_snapshot(
    symbol: str = Query(...),
    trade_date: str = Query(..., alias="date", pattern=DATE_PATTERN),
) -> dict:
    """Return historical market context (sentiment, rates, WTI, FX, implied PER) on/before a target date."""
    sym = symbol.upper()
    if sym not in INSTRUMENT_MAP:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {symbol}")
    try:
        target_dt = date.fromisoformat(trade_date)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=f"Invalid date: {trade_date}") from exc
    if target_dt < date(1970, 1, 1):
        raise HTTPException(status_code=422, detail="date must be on or after 1970-01-01")

    inst = INSTRUMENT_MAP[sym]
    min_lookback = (target_dt - timedelta(days=10)).isoformat()
    conn = get_connection()
    try:
        price_row = conn.execute(
            """
            SELECT trade_date, close FROM daily_prices
            WHERE symbol = ? AND trade_date <= ? AND trade_date >= ?
            ORDER BY trade_date DESC LIMIT 1
            """,
            (sym, trade_date, min_lookback),
        ).fetchone()
        close_price = float(price_row["close"]) if price_row else None
        resolved_date = price_row["trade_date"] if price_row else trade_date

        sent_row = conn.execute(
            """
            SELECT value, label FROM sentiment_series
            WHERE indicator = ? AND trade_date <= ? AND trade_date >= ?
            ORDER BY trade_date DESC LIMIT 1
            """,
            (inst.sentiment_key, resolved_date, min_lookback),
        ).fetchone()

        def _macro_at(key: str) -> float | None:
            r = conn.execute(
                """
                SELECT value FROM macro_series
                WHERE indicator_key = ? AND trade_date <= ? AND trade_date >= ?
                ORDER BY trade_date DESC LIMIT 1
                """,
                (key, resolved_date, min_lookback),
            ).fetchone()
            return round(float(r["value"]), 2) if r and r["value"] is not None else None

        us10y = _macro_at("US10Y")
        wti = _macro_at("WTI")
        usdkrw = _macro_at("USDKRW")

        # Interpolate historical implied PER from annual anchors (or daily_valuations if exact match)
        implied_per: float | None = None
        dv_row = conn.execute(
            "SELECT per_ttm FROM daily_valuations WHERE symbol = ? AND trade_date = ?",
            (sym, resolved_date),
        ).fetchone()
        if dv_row and dv_row["per_ttm"] is not None and float(dv_row["per_ttm"]) > 0:
            implied_per = round(float(dv_row["per_ttm"]), 1)
        elif close_price and close_price > 0:
            _, anchors, _ = load_valuation_anchors(conn, sym)
            eps = interpolate_anchor_value(resolved_date, anchors, "implied_eps")
            if eps and eps > 0:
                implied_per = round(close_price / eps, 1)

        return {
            "symbol": inst.symbol,
            "date": resolved_date,
            "close_price": close_price,
            "sentiment_key": inst.sentiment_key,
            "sentiment_value": round(float(sent_row["value"]), 1) if sent_row else None,
            "sentiment_label": sent_row["label"] if sent_row else None,
            "us10y": us10y,
            "wti": wti,
            "usdkrw": usdkrw,
            "implied_per": implied_per,
        }
    finally:
        conn.close()


@router.get("/indices/{symbol}/overlay")
def get_index_overlay(
    symbol: str,
    range: str = Query(default="5Y", pattern="^(3M|6M|1Y|3Y|5Y|10Y|ALL)$"),
    overlay: str = Query(default="sentiment"),
    currency: str = Query(default="NATIVE", pattern="^(NATIVE|KRW)$"),
    start: str | None = Query(default=None, pattern=DATE_PATTERN),
    end: str | None = Query(default=None, pattern=DATE_PATTERN),
) -> dict:
    sym = symbol.upper()
    if sym not in INSTRUMENT_MAP:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {symbol}")

    inst = INSTRUMENT_MAP[sym]
    eff_start, eff_end, sec_start = _resolve_date_bounds(range, start, end)
    krw_applied = currency == "KRW" and inst.currency == "USD"
    conn = get_connection()
    try:
        dates, native_prices = load_price_series(conn, sym, eff_start, eff_end)
        prices: list[float | None] = list(native_prices)
        fx_values: list[float | None] | None = None
        fx_start: float | None = None
        fx_end: float | None = None
        fx_change_pct: float | None = None
        fx_latest: float | None = None

        if krw_applied and dates:
            fx_map = load_usdkrw_map(conn, sec_start, eff_end)
            aligned_fx = align_series_locf(dates, fx_map, max_carry_days=7)
            fx_values = [pt["value"] for pt in aligned_fx]
            fx_start, fx_end, fx_change_pct = compute_fx_summary(fx_values)
            fx_latest = lookup_usdkrw_on_or_before(conn, dates[-1])
            prices = [
                round(p * fx, 2) if (p is not None and fx is not None and fx > 0) else None
                for p, fx in zip(native_prices, fx_values)
            ]

        ov_keys = resolve_overlay_keys(overlay, inst.sentiment_key)
        overlays_list, overlays_same_unit = load_multi_overlays(
            conn, ov_keys, dates, sec_start, eff_end, ref_prices=prices
        )
        if overlays_list:
            primary_ov = overlays_list[0]
            overlay_meta = {
                k: primary_ov[k]
                for k in ("key", "kind", "name", "unit", "fear_threshold", "greed_threshold")
            }
            ov_vals = primary_ov["values"]
            ov_carried = primary_ov["carried_forward"]
            corr = primary_ov["correlation"]
        else:
            overlay_meta = None
            ov_vals = []
            ov_carried = []
            corr = None
        valid_prices = [p for p in prices if p is not None and p > 0]
        period_dd = compute_max_drawdown(prices)
        period_ret = (
            round(((valid_prices[-1] - valid_prices[0]) / valid_prices[0]) * 100.0, 1)
            if len(valid_prices) >= 2
            else None
        )

        _, eps_anchors, bps_anchors = load_valuation_anchors(conn, sym)
        if krw_applied and (eps_anchors or bps_anchors):
            all_anchor_dates = [a["date"] for a in eps_anchors] + [a["date"] for a in bps_anchors]
            anchor_min = (date.fromisoformat(min(all_anchor_dates)) - timedelta(days=30)).isoformat()
            anchor_fx_map = load_usdkrw_map(conn, anchor_min)
            sorted_fx_dates = sorted(anchor_fx_map.keys())

            def _batch_fx_lookup(dt_str: str) -> float | None:
                pos = bisect_right(sorted_fx_dates, dt_str) - 1
                return anchor_fx_map[sorted_fx_dates[pos]] if pos >= 0 else None

            for a in eps_anchors:
                fx_a = _batch_fx_lookup(a["date"])
                if fx_a:
                    a["implied_eps"] = round(float(a["implied_eps"]) * fx_a, 4)
            for a in bps_anchors:
                fx_a = _batch_fx_lookup(a["date"])
                if fx_a:
                    a["implied_bps"] = round(float(a["implied_bps"]) * fx_a, 4)

        return {
            "symbol": inst.symbol,
            "name": inst.name,
            "currency": "KRW" if krw_applied else inst.currency,
            "native_currency": inst.currency,
            "currency_mode": "KRW" if krw_applied else "NATIVE",
            "range": range,
            "start": eff_start,
            "end": eff_end,
            "overlay": overlay_meta,
            "overlays": overlays_list,
            "overlays_same_unit": overlays_same_unit,
            "dates": dates,
            "prices": prices,
            "native_prices": native_prices if krw_applied else None,
            "fx_values": fx_values,
            "fx_latest": fx_latest,
            "fx_start": fx_start,
            "fx_end": fx_end,
            "fx_change_pct": fx_change_pct,
            "overlay_values": ov_vals,
            "overlay_carried_forward": ov_carried,
            "overlay_has_data": any(ov["has_data"] for ov in overlays_list),
            "correlation": corr,
            "period_drawdown_pct": period_dd,
            "period_return_pct": period_ret,
            "eps_anchors": eps_anchors,
            "bps_anchors": bps_anchors,
        }
    finally:
        conn.close()


@router.get("/compare")
def get_compare_series(
    symbols: str = Query(default="SPX,NDX,KOSPI"),
    range: str = Query(default="5Y", pattern="^(3M|6M|1Y|3Y|5Y|10Y|ALL)$"),
    overlay: str = Query(default="none"),
    currency: str = Query(default="NATIVE", pattern="^(NATIVE|KRW)$"),
    start: str | None = Query(default=None, pattern=DATE_PATTERN),
    end: str | None = Query(default=None, pattern=DATE_PATTERN),
) -> dict:
    requested = [s.strip().upper() for s in symbols.split(",") if s.strip()]
    unknown = [s for s in requested if s not in INSTRUMENT_MAP]
    if unknown:
        raise HTTPException(status_code=400, detail=f"Unknown symbols: {', '.join(unknown)}")
    valid = list(dict.fromkeys(requested))
    if not valid:
        raise HTTPException(status_code=400, detail="No valid symbols provided")

    eff_start, eff_end, sec_start = _resolve_date_bounds(range, start, end)
    conn = get_connection()
    try:
        raw_by_sym: dict[str, dict[str, float]] = {}
        all_dates_set: set[str] = set()
        for sym in valid:
            sql = "SELECT trade_date, close FROM daily_prices WHERE symbol = ? AND trade_date >= ?"
            params: list = [sym, eff_start]
            if eff_end:
                sql += " AND trade_date <= ?"
                params.append(eff_end)
            sql += " ORDER BY trade_date ASC"
            rows = conn.execute(sql, params).fetchall()
            m = {r["trade_date"]: float(r["close"]) for r in rows}
            raw_by_sym[sym] = m
            all_dates_set.update(m.keys())

        dates = sorted(all_dates_set)
        # Anchor Base=100 to the earliest common overlap date when multiple series have data
        aligned_by_sym = {
            sym: align_series_locf(dates, raw_by_sym[sym], max_carry_days=5)
            for sym in valid
        }
        non_empty_syms = [s for s in valid if any(pt["value"] is not None for pt in aligned_by_sym[s])]
        common_start_idx: int | None = None
        if len(non_empty_syms) >= 2:
            for idx, _ in enumerate(dates):
                if all(aligned_by_sym[s][idx]["value"] is not None for s in non_empty_syms):
                    common_start_idx = idx
                    break
        if common_start_idx is not None and common_start_idx > 0:
            dates = dates[common_start_idx:]
            aligned_by_sym = {s: aligned_by_sym[s][common_start_idx:] for s in valid}

        has_usd = any(INSTRUMENT_MAP[s].currency == "USD" for s in valid)
        krw_applied = currency == "KRW" and has_usd and bool(dates)
        fx_values: list[float | None] | None = None
        fx_start: float | None = None
        fx_end: float | None = None
        fx_change_pct: float | None = None
        if krw_applied:
            fx_map = load_usdkrw_map(conn, sec_start, eff_end)
            aligned_fx = align_series_locf(dates, fx_map, max_carry_days=7)
            fx_values = [pt["value"] for pt in aligned_fx]
            fx_start, fx_end, fx_change_pct = compute_fx_summary(fx_values)

        series_out = []
        drawdowns: dict[str, float] = {}
        for sym in valid:
            aligned = aligned_by_sym[sym]
            raw_vals = [pt["value"] for pt in aligned]
            if krw_applied and INSTRUMENT_MAP[sym].currency == "USD" and fx_values is not None:
                base_vals = [
                    round(v * fx, 2) if (v is not None and fx is not None and fx > 0) else None
                    for v, fx in zip(raw_vals, fx_values)
                ]
            else:
                base_vals = raw_vals
            first_valid = next((v for v in base_vals if v is not None and v > 0), None)
            normalized = [
                round((v / first_valid) * 100.0, 2)
                if (v is not None and first_valid)
                else None
                for v in base_vals
            ]
            dd = compute_max_drawdown(normalized)
            if dd is not None:
                drawdowns[sym] = dd
            series_out.append(
                {
                    "symbol": sym,
                    "name": INSTRUMENT_MAP[sym].name,
                    "currency": INSTRUMENT_MAP[sym].currency,
                    "values": normalized,
                    "raw_values": raw_vals,
                    "krw_values": base_vals if (krw_applied and INSTRUMENT_MAP[sym].currency == "USD") else None,
                    "carried_forward": [pt["is_carried_forward"] for pt in aligned],
                    "period_drawdown_pct": dd,
                }
            )

        overlay_meta = None
        overlay_values = None
        overlay_carried = None
        overlays_list: list[dict] = []
        overlays_same_unit = True
        ov_req = overlay.strip()
        if ov_req and ov_req.lower() != "none":
            primary = INSTRUMENT_MAP[valid[0]]
            ov_keys = resolve_overlay_keys(ov_req, primary.sentiment_key)
            if ov_keys:
                overlays_list, overlays_same_unit = load_multi_overlays(
                    conn, ov_keys, dates, sec_start, eff_end, ref_prices=None
                )
                primary_ov = overlays_list[0]
                overlay_meta = {
                    k: primary_ov[k]
                    for k in ("key", "kind", "name", "unit", "fear_threshold", "greed_threshold")
                }
                overlay_values = primary_ov["values"]
                overlay_carried = primary_ov["carried_forward"]

        correlations = {}
        if overlay_values is not None:
            for s in series_out:
                c = compute_pearson_correlation(s["values"], overlay_values)
                if c is not None:
                    correlations[s["symbol"]] = c

        return {
            "range": range,
            "start": eff_start,
            "end": eff_end,
            "currency_mode": "KRW" if krw_applied else "NATIVE",
            "fx_values": fx_values,
            "fx_start": fx_start,
            "fx_end": fx_end,
            "fx_change_pct": fx_change_pct,
            "dates": dates,
            "series": series_out,
            "overlay": overlay_meta,
            "overlays": overlays_list,
            "overlays_same_unit": overlays_same_unit,
            "overlay_values": overlay_values,
            "overlay_carried_forward": overlay_carried,
            "overlay_has_data": any(ov["has_data"] for ov in overlays_list) if overlays_list else False,
            "correlations": correlations,
            "period_drawdowns": drawdowns,
        }
    finally:
        conn.close()


@router.get("/macro/{key}")
def get_macro_series(
    key: str,
    range: str = Query(default="5Y", pattern="^(3M|6M|1Y|3Y|5Y|10Y|ALL)$"),
    start: str | None = Query(default=None, pattern=DATE_PATTERN),
    end: str | None = Query(default=None, pattern=DATE_PATTERN),
) -> dict:
    k = key.upper()
    if k not in MACRO_MAP:
        raise HTTPException(status_code=404, detail=f"Unknown macro indicator: {key}")
    spec = MACRO_MAP[k]
    eff_start, eff_end, _ = _resolve_date_bounds(range, start, end)
    conn = get_connection()
    try:
        sql = "SELECT trade_date, value, source FROM macro_series WHERE indicator_key = ? AND trade_date >= ?"
        params: list = [k, eff_start]
        if eff_end:
            sql += " AND trade_date <= ?"
            params.append(eff_end)
        sql += " ORDER BY trade_date ASC"
        rows = conn.execute(sql, params).fetchall()
        return {
            "key": spec.key,
            "name": spec.name,
            "korean_name": spec.korean_name,
            "unit": spec.unit,
            "range": range,
            "dates": [r["trade_date"] for r in rows],
            "values": [float(r["value"]) for r in rows],
        }
    finally:
        conn.close()
