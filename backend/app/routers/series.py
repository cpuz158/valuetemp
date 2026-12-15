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


@router.get("/indices/{symbol}/overlay")
def get_index_overlay(
    symbol: str,
    range: str = Query(default="5Y", pattern="^(3M|6M|1Y|3Y|5Y|10Y|ALL)$"),
    overlay: str = Query(default="sentiment"),
    start: str | None = Query(default=None, pattern=DATE_PATTERN),
    end: str | None = Query(default=None, pattern=DATE_PATTERN),
) -> dict:
    sym = symbol.upper()
    if sym not in INSTRUMENT_MAP:
        raise HTTPException(status_code=404, detail=f"Unknown symbol: {symbol}")

    inst = INSTRUMENT_MAP[sym]
    eff_start, eff_end, sec_start = _resolve_date_bounds(range, start, end)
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
        prices = [float(r["close"]) for r in price_rows]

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
        period_dd = compute_max_drawdown(prices)
        period_ret = (
            round(((prices[-1] - prices[0]) / prices[0]) * 100.0, 1)
            if (len(prices) >= 2 and prices[0] > 0)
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

        return {
            "symbol": inst.symbol,
            "name": inst.name,
            "currency": inst.currency,
            "range": range,
            "start": eff_start,
            "end": eff_end,
            "overlay": overlay_meta,
            "overlays": overlays_list,
            "overlays_same_unit": overlays_same_unit,
            "dates": dates,
            "prices": prices,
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

        series_out = []
        drawdowns: dict[str, float] = {}
        for sym in valid:
            aligned = aligned_by_sym[sym]
            first_valid = next((pt["value"] for pt in aligned if pt["value"] is not None), None)
            normalized = [
                round((pt["value"] / first_valid) * 100.0, 2)
                if (pt["value"] is not None and first_valid)
                else None
                for pt in aligned
            ]
            dd = compute_max_drawdown(normalized)
            if dd is not None:
                drawdowns[sym] = dd
            series_out.append(
                {
                    "symbol": sym,
                    "name": INSTRUMENT_MAP[sym].name,
                    "values": normalized,
                    "raw_values": [pt["value"] for pt in aligned],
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
