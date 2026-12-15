"""Time-series routers: index overlay (sentiment or macro), multi-index compare, and macro detail."""

from __future__ import annotations

from datetime import date, timedelta

from fastapi import APIRouter, HTTPException, Query

from ..config import INSTRUMENT_MAP, MACRO_MAP
from ..db import get_connection
from ..services.analytics import (
    align_series_locf,
    compute_bps_anchors,
    compute_eps_anchors,
    compute_max_drawdown,
    compute_pearson_correlation,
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


def _load_overlay_series(conn, overlay_key: str, sec_start: str, eff_end: str | None) -> tuple[dict, dict[str, float]]:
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


def _resolve_overlay_keys(overlay_param: str, default_sentiment_key: str) -> list[str]:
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


def _load_multi_overlays(
    conn,
    keys: list[str],
    dates: list[str],
    sec_start: str,
    eff_end: str | None,
    ref_prices: list[float] | None = None,
) -> tuple[list[dict], bool]:
    overlays_out: list[dict] = []
    for k in keys:
        meta, sec_map = _load_overlay_series(conn, k, sec_start, eff_end)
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
        if s in ("%", "%p"):
            return "pct"
        return s

    families = {_unit_family(ov.get("unit")) for ov in overlays_out}
    same_unit = len(families) <= 1
    return overlays_out, same_unit


def _load_usdkrw_map(conn, sec_start: str, eff_end: str | None) -> dict[str, float]:
    sql = "SELECT trade_date, value FROM macro_series WHERE indicator_key = 'USDKRW' AND trade_date >= ?"
    params: list = [sec_start]
    if eff_end:
        sql += " AND trade_date <= ?"
        params.append(eff_end)
    sql += " ORDER BY trade_date ASC"
    rows = conn.execute(sql, params).fetchall()
    return {r["trade_date"]: float(r["value"]) for r in rows}


def _lookup_usdkrw_on_or_before(conn, target_date: str) -> float | None:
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


def _compute_fx_summary(fx_values: list[float | None]) -> tuple[float | None, float | None, float | None]:
    valid_fx = [v for v in fx_values if v is not None and v > 0]
    if not valid_fx:
        return None, None, None
    fx_start = round(valid_fx[0], 1)
    fx_end = round(valid_fx[-1], 1)
    fx_chg = round(((valid_fx[-1] - valid_fx[0]) / valid_fx[0]) * 100.0, 1) if len(valid_fx) >= 2 else 0.0
    return fx_start, fx_end, fx_chg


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
            annual_rows = [
                dict(r)
                for r in conn.execute(
                    "SELECT year, as_of_date, close_price, per_ttm, pbr FROM annual_valuations WHERE symbol = ? ORDER BY year ASC",
                    (sym,),
                ).fetchall()
            ]
            latest_p = conn.execute(
                "SELECT trade_date, close FROM daily_prices WHERE symbol = ? ORDER BY trade_date DESC LIMIT 1",
                (sym,),
            ).fetchone()
            latest_v = conn.execute(
                "SELECT per_ttm FROM daily_valuations WHERE symbol = ? ORDER BY trade_date DESC LIMIT 1",
                (sym,),
            ).fetchone()
            anchors = compute_eps_anchors(
                annual_rows,
                latest_p["trade_date"] if latest_p else None,
                float(latest_p["close"]) if latest_p else None,
                float(latest_v["per_ttm"]) if (latest_v and latest_v["per_ttm"] is not None) else None,
            )
            if anchors:
                t_ord = date.fromisoformat(resolved_date).toordinal()
                parsed = sorted(
                    [(date.fromisoformat(a["date"]).toordinal(), float(a["implied_eps"])) for a in anchors if a.get("implied_eps", 0) > 0],
                    key=lambda x: x[0],
                )
                if parsed and t_ord >= parsed[0][0]:
                    if t_ord >= parsed[-1][0]:
                        eps = parsed[-1][1]
                    else:
                        eps = parsed[0][1]
                        for i in range(len(parsed) - 1):
                            d0, e0 = parsed[i]
                            d1, e1 = parsed[i + 1]
                            if d0 <= t_ord <= d1:
                                ratio = (t_ord - d0) / (d1 - d0) if d1 > d0 else 0.0
                                eps = e0 + (e1 - e0) * ratio
                                break
                    if eps > 0:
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
        sql = "SELECT trade_date, close FROM daily_prices WHERE symbol = ? AND trade_date >= ?"
        params: list = [sym, eff_start]
        if eff_end:
            sql += " AND trade_date <= ?"
            params.append(eff_end)
        sql += " ORDER BY trade_date ASC"
        price_rows = conn.execute(sql, params).fetchall()
        dates = [r["trade_date"] for r in price_rows]
        native_prices = [float(r["close"]) for r in price_rows]
        prices: list[float | None] = list(native_prices)
        fx_values: list[float | None] | None = None
        fx_start: float | None = None
        fx_end: float | None = None
        fx_change_pct: float | None = None
        fx_latest: float | None = None

        if krw_applied and dates:
            fx_map = _load_usdkrw_map(conn, sec_start, eff_end)
            aligned_fx = align_series_locf(dates, fx_map, max_carry_days=7)
            fx_values = [pt["value"] for pt in aligned_fx]
            fx_start, fx_end, fx_change_pct = _compute_fx_summary(fx_values)
            fx_latest = _lookup_usdkrw_on_or_before(conn, dates[-1])
            prices = [
                round(p * fx, 2) if (p is not None and fx is not None and fx > 0) else None
                for p, fx in zip(native_prices, fx_values)
            ]

        ov_keys = _resolve_overlay_keys(overlay, inst.sentiment_key)
        overlays_list, overlays_same_unit = _load_multi_overlays(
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

        annual_rows = [
            dict(r)
            for r in conn.execute(
                """
                SELECT year, as_of_date, close_price, per_ttm, pbr
                FROM annual_valuations
                WHERE symbol = ?
                ORDER BY year ASC
                """,
                (sym,),
            ).fetchall()
        ]
        latest_price_row = conn.execute(
            "SELECT trade_date, close FROM daily_prices WHERE symbol = ? ORDER BY trade_date DESC LIMIT 1",
            (sym,),
        ).fetchone()
        latest_val_row = conn.execute(
            "SELECT per_ttm, pbr FROM daily_valuations WHERE symbol = ? ORDER BY trade_date DESC LIMIT 1",
            (sym,),
        ).fetchone()
        eps_anchors = compute_eps_anchors(
            annual_rows,
            latest_price_row["trade_date"] if latest_price_row else None,
            float(latest_price_row["close"]) if latest_price_row else None,
            float(latest_val_row["per_ttm"]) if (latest_val_row and latest_val_row["per_ttm"] is not None) else None,
        )
        bps_anchors = compute_bps_anchors(
            annual_rows,
            latest_price_row["trade_date"] if latest_price_row else None,
            float(latest_price_row["close"]) if latest_price_row else None,
            float(latest_val_row["pbr"]) if (latest_val_row and latest_val_row["pbr"] is not None) else None,
        )
        if krw_applied:
            for a in eps_anchors:
                fx_a = _lookup_usdkrw_on_or_before(conn, a["date"])
                if fx_a:
                    a["implied_eps"] = round(float(a["implied_eps"]) * fx_a, 4)
            for a in bps_anchors:
                fx_a = _lookup_usdkrw_on_or_before(conn, a["date"])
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
            fx_map = _load_usdkrw_map(conn, sec_start, eff_end)
            aligned_fx = align_series_locf(dates, fx_map, max_carry_days=7)
            fx_values = [pt["value"] for pt in aligned_fx]
            fx_start, fx_end, fx_change_pct = _compute_fx_summary(fx_values)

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
            ov_keys = _resolve_overlay_keys(ov_req, primary.sentiment_key)
            if ov_keys:
                overlays_list, overlays_same_unit = _load_multi_overlays(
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
