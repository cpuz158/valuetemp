"""Pure domain analytics functions (no FastAPI or SQLite dependencies)."""

from __future__ import annotations

import math
from datetime import date, timedelta
from typing import Iterable


def _median(vals: list[float]) -> float | None:
    if not vals:
        return None
    s = sorted(vals)
    m = len(s)
    mid = m // 2
    if m % 2 == 1:
        return s[mid]
    return (s[mid - 1] + s[mid]) / 2.0


def _ewma(vals: list[float], decay: float = 0.75) -> float | None:
    """Recent-weighted exponential mean (oldest gets smallest weight, newest gets weight 1.0)."""
    if not vals:
        return None
    n = len(vals)
    weights = [decay ** (n - 1 - i) for i in range(n)]
    w_sum = sum(weights)
    if w_sum <= 0:
        return None
    return sum(v * w for v, w in zip(vals, weights)) / w_sum


def compute_metric_stats(values: list[float], live: float | None) -> dict:
    """Compute 10Y/5Y mean, median, EWMA, sample std (ddof=1), gap %, Z-score, and percentile."""
    if live is not None and not math.isfinite(float(live)):
        live = None
    clean = [float(v) for v in values if v is not None and math.isfinite(float(v))]
    n10 = len(clean)
    if n10 == 0:
        return {
            "live": live,
            "avg_10y": None,
            "avg_5y": None,
            "median_10y": None,
            "median_5y": None,
            "ewma_10y": None,
            "std_10y": None,
            "min_10y": None,
            "max_10y": None,
            "gap_10y_pct": None,
            "gap_5y_pct": None,
            "gap_median_10y_pct": None,
            "gap_median_5y_pct": None,
            "gap_ewma_10y_pct": None,
            "diff_10y": None,
            "diff_5y": None,
            "diff_median_10y": None,
            "diff_median_5y": None,
            "diff_ewma_10y": None,
            "z_score_10y": None,
            "percentile_10y": None,
            "sample_years_10y": 0,
            "sample_years_5y": 0,
        }

    avg10 = sum(clean) / n10
    last5 = clean[-5:]
    n5 = len(last5)
    avg5 = sum(last5) / n5
    med10 = _median(clean)
    med5 = _median(last5)
    ewma10 = _ewma(clean, decay=0.75)

    std10: float | None = None
    if n10 >= 2:
        var = sum((v - avg10) ** 2 for v in clean) / (n10 - 1)
        std10 = math.sqrt(var)

    min10 = min(clean)
    max10 = max(clean)

    def _gap(ref: float | None) -> float | None:
        if live is None or ref is None or ref <= 0:
            return None
        return round(((live - ref) / ref) * 100.0, 1)

    def _diff(ref: float | None) -> float | None:
        if live is None or ref is None:
            return None
        return round(live - ref, 2)

    z10 = (live - avg10) / std10 if (live is not None and std10 is not None and std10 > 0) else None
    pct = round((sum(1 for v in clean if v <= live) / n10) * 100.0) if live is not None else None

    return {
        "live": round(live, 2) if live is not None else None,
        "avg_10y": round(avg10, 2),
        "avg_5y": round(avg5, 2),
        "median_10y": round(med10, 2) if med10 is not None else None,
        "median_5y": round(med5, 2) if med5 is not None else None,
        "ewma_10y": round(ewma10, 2) if ewma10 is not None else None,
        "std_10y": round(std10, 2) if std10 is not None else None,
        "min_10y": round(min10, 2),
        "max_10y": round(max10, 2),
        "gap_10y_pct": _gap(avg10),
        "gap_5y_pct": _gap(avg5),
        "gap_median_10y_pct": _gap(med10),
        "gap_median_5y_pct": _gap(med5),
        "gap_ewma_10y_pct": _gap(ewma10),
        "diff_10y": _diff(avg10),
        "diff_5y": _diff(avg5),
        "diff_median_10y": _diff(med10),
        "diff_median_5y": _diff(med5),
        "diff_ewma_10y": _diff(ewma10),
        "z_score_10y": round(z10, 2) if z10 is not None else None,
        "percentile_10y": pct,
        "sample_years_10y": n10,
        "sample_years_5y": n5,
    }


def resolve_baseline_stat(stats: dict, baseline: str) -> tuple[float | None, float | None]:
    """Return (reference_value, gap_pct) for the requested baseline mode."""
    mapping = {
        "median_5y": ("median_5y", "gap_median_5y_pct"),
        "median_10y": ("median_10y", "gap_median_10y_pct"),
        "ewma_10y": ("ewma_10y", "gap_ewma_10y_pct"),
        "mean_10y": ("avg_10y", "gap_10y_pct"),
        "mean_5y": ("avg_5y", "gap_5y_pct"),
    }
    ref_key, gap_key = mapping.get(baseline, ("median_5y", "gap_median_5y_pct"))
    return stats.get(ref_key), stats.get(gap_key)


def compute_annual_yield_gaps(
    annual_rows: list[dict],
    us10y_by_date: dict[str, float],
    live_per: float | None,
    live_us10y: float | None,
) -> dict:
    """Compute year-end Earnings Yield (100 / PER) minus US10Y yield gap series and baseline stats."""
    sorted_rows = sorted(annual_rows, key=lambda r: int(r["year"]))
    dates = [str(r["as_of_date"]) for r in sorted_rows if r.get("as_of_date")]
    aligned_rates = align_series_locf(dates, us10y_by_date, max_carry_days=14)
    rate_by_date = {item["date"]: item["value"] for item in aligned_rates}

    points: list[dict] = []
    yg_vals: list[float] = []
    for row in sorted_rows:
        per = row.get("per_ttm")
        as_of = str(row.get("as_of_date") or "")
        us10y = rate_by_date.get(as_of)
        raw_ey = (100.0 / float(per)) if (per is not None and float(per) > 0) else None
        ey = round(raw_ey, 2) if raw_ey is not None else None
        yg = round(raw_ey - float(us10y), 2) if (raw_ey is not None and us10y is not None) else None
        if yg is not None:
            yg_vals.append(yg)
        points.append(
            {
                "year": int(row["year"]),
                "as_of_date": as_of,
                "per_ttm": round(float(per), 2) if per is not None else None,
                "earnings_yield_pct": ey,
                "us10y_pct": round(float(us10y), 2) if us10y is not None else None,
                "yield_gap_pct": yg,
                "is_verified": int(row.get("is_verified", 1)),
            }
        )

    live_yg = None
    live_ey = None
    if live_per is not None and live_per > 0 and live_us10y is not None:
        raw_live_ey = 100.0 / float(live_per)
        live_ey = round(raw_live_ey, 2)
        live_yg = round(raw_live_ey - float(live_us10y), 2)

    stats = compute_metric_stats(yg_vals, live_yg)
    # Relative % gaps are undefined/explosive on signed %p spreads; use additive diff_* (%p) instead.
    for gap_key in ("gap_10y_pct", "gap_5y_pct", "gap_median_10y_pct", "gap_median_5y_pct", "gap_ewma_10y_pct"):
        stats[gap_key] = None
    return {
        "annual": points,
        "live_earnings_yield_pct": live_ey,
        "live_us10y_pct": round(float(live_us10y), 2) if live_us10y is not None else None,
        "stats": stats,
    }


def select_completed_window(annual_rows: Iterable[dict], current_year: int, years: int = 10) -> list[dict]:
    """Return the latest N completed calendar years strictly prior to current_year, ascending."""
    completed = [r for r in annual_rows if int(r["year"]) < current_year]
    completed.sort(key=lambda r: int(r["year"]))
    return completed[-years:]


def compute_yield_gap(spx_per: float | None, us10y_pct: float | None) -> dict | None:
    """Calculate S&P 500 Earnings Yield (100 / PER) minus US 10Y Treasury Yield."""
    if spx_per is None or us10y_pct is None or spx_per <= 0:
        return None
    ey = 100.0 / spx_per
    gap = ey - us10y_pct
    return {
        "spx_per": round(spx_per, 2),
        "earnings_yield_pct": round(ey, 2),
        "us10y_pct": round(us10y_pct, 2),
        "yield_gap_pct": round(gap, 2),
    }


def standardize_sentiment(indicator: str, value: float | None) -> float | None:
    """Normalize sentiment onto 0 (Extreme Fear) .. 100 (Extreme Greed)."""
    if value is None:
        return None
    if indicator == "CNN_FG":
        return round(max(0.0, min(100.0, float(value))), 1)
    scaled = (45.0 - float(value)) / (45.0 - 10.0) * 100.0
    return round(max(0.0, min(100.0, scaled)), 1)


def align_series_locf(
    target_dates: list[str],
    source_by_date: dict[str, float],
    max_carry_days: int = 5,
) -> list[dict]:
    """Align a secondary series to target_dates using LOCF up to max_carry_days calendar days."""
    if not target_dates:
        return []
    sorted_src = sorted(source_by_date.items())
    src_idx = 0
    last_dt: date | None = None
    last_val: float | None = None
    out: list[dict] = []

    for dt_str in target_dates:
        cur_dt = date.fromisoformat(dt_str)
        while src_idx < len(sorted_src) and sorted_src[src_idx][0] <= dt_str:
            last_dt = date.fromisoformat(sorted_src[src_idx][0])
            last_val = sorted_src[src_idx][1]
            src_idx += 1

        if last_dt is not None and last_val is not None:
            delta_days = (cur_dt - last_dt).days
            if delta_days == 0:
                out.append({"date": dt_str, "value": last_val, "is_carried_forward": False})
            elif 0 < delta_days <= max_carry_days:
                out.append({"date": dt_str, "value": last_val, "is_carried_forward": True})
            else:
                out.append({"date": dt_str, "value": None, "is_carried_forward": False})
        else:
            out.append({"date": dt_str, "value": None, "is_carried_forward": False})
    return out


def compute_macro_summary(points: list[tuple[str, float]]) -> dict:
    """Compute latest value, 1D delta, and honest sample-window percentile for a sorted macro series."""
    if not points:
        return {
            "as_of_date": None,
            "latest_value": None,
            "change_1d": None,
            "change_1d_pct": None,
            "min_10y": None,
            "max_10y": None,
            "percentile_10y": None,
            "percentile": None,
            "sample_years": 0.0,
            "window_label": "0Y",
            "sample_count": 0,
        }
    first_date = date.fromisoformat(points[0][0])
    latest_date_str, latest_val = points[-1]
    latest_date = date.fromisoformat(latest_date_str)
    span_days = max(0, (latest_date - first_date).days)
    span_years = round(span_days / 365.25, 1)
    if span_years >= 8.5:
        window_label = "10Y"
    elif span_days < 300:
        window_label = f"{max(1, round(span_days / 30.0))}M"
    else:
        window_label = f"{max(1, round(span_years))}Y"

    prev_val = points[-2][1] if len(points) >= 2 else None
    chg_1d = round(latest_val - prev_val, 3) if prev_val is not None else None
    chg_1d_pct = (
        round(((latest_val - prev_val) / abs(prev_val)) * 100.0, 2)
        if (prev_val is not None and abs(prev_val) > 1e-9)
        else None
    )
    vals = [v for _, v in points]
    min_v = min(vals)
    max_v = max(vals)
    pct = round((sum(1 for v in vals if v <= latest_val) / len(vals)) * 100.0)
    return {
        "as_of_date": latest_date_str,
        "latest_value": round(latest_val, 3),
        "change_1d": chg_1d,
        "change_1d_pct": chg_1d_pct,
        "min_10y": round(min_v, 3),
        "max_10y": round(max_v, 3),
        "percentile_10y": pct if span_years >= 8.5 else None,
        "percentile": pct,
        "sample_years": span_years,
        "window_label": window_label,
        "sample_count": len(vals),
    }


def compute_drawdown_52w(price_points: list[tuple[str, float]]) -> dict:
    """Compute 52-week peak and current drawdown % from sorted (trade_date, close) points."""
    if not price_points:
        return {"high_52w": None, "high_52w_date": None, "drawdown_52w_pct": None}
    latest_str, latest_close = price_points[-1]
    cutoff = (date.fromisoformat(latest_str) - timedelta(days=365)).isoformat()
    recent = [(d, c) for d, c in price_points if d >= cutoff and c > 0]
    if not recent:
        return {"high_52w": None, "high_52w_date": None, "drawdown_52w_pct": None}
    peak_date, peak_val = max(recent, key=lambda x: x[1])
    dd_pct = ((latest_close - peak_val) / peak_val) * 100.0 if peak_val > 0 else 0.0
    return {
        "high_52w": round(peak_val, 2),
        "high_52w_date": peak_date,
        "drawdown_52w_pct": round(dd_pct, 1),
    }


def compute_pearson_correlation(
    series_a: list[float | None],
    series_b: list[float | None],
    min_points: int = 15,
) -> dict | None:
    """Compute Pearson r over non-null paired observations."""
    pairs = [
        (float(a), float(b))
        for a, b in zip(series_a, series_b)
        if a is not None and b is not None and math.isfinite(float(a)) and math.isfinite(float(b))
    ]
    n = len(pairs)
    if n < min_points:
        return None
    mean_a = sum(x for x, _ in pairs) / n
    mean_b = sum(y for _, y in pairs) / n
    cov = sum((x - mean_a) * (y - mean_b) for x, y in pairs)
    var_a = sum((x - mean_a) ** 2 for x, _ in pairs)
    var_b = sum((y - mean_b) ** 2 for _, y in pairs)
    denom = math.sqrt(var_a * var_b)
    if denom <= 1e-12:
        return None
    return {"r": round(cov / denom, 2), "n": n}


def compute_fear_forward_returns(
    price_points: list[tuple[str, float]],
    sentiment_by_date: dict[str, float],
    indicator: str,
    threshold: float | None = None,
    cooldown_trading_days: int = 20,
) -> dict | None:
    """Backtest forward 6M (~126 trading days) and 12M (~252 trading days) returns after fear signals.

    Uses a non-overlapping cooldown window so prolonged crash clusters are not over-counted.
    """
    if len(price_points) < 160 or not sentiment_by_date:
        return None

    is_vk = indicator == "VKOSPI"
    eff_threshold = threshold if threshold is not None else (28.0 if is_vk else 25.0)

    dates = [d for d, _ in price_points]
    closes = [c for _, c in price_points]
    aligned_sent = align_series_locf(dates, sentiment_by_date, max_carry_days=5)

    ret_6m: list[float] = []
    ret_12m: list[float] = []
    last_trigger_idx = -cooldown_trading_days - 1
    first_signal_date: str | None = None

    for idx, item in enumerate(aligned_sent):
        val = item["value"]
        if val is None:
            continue
        is_fear = (val >= eff_threshold) if is_vk else (val <= eff_threshold)
        if not is_fear:
            continue
        if idx - last_trigger_idx < cooldown_trading_days:
            continue
        if closes[idx] <= 0:
            continue
        last_trigger_idx = idx
        if first_signal_date is None:
            first_signal_date = dates[idx]

        if idx + 126 < len(closes) and closes[idx + 126] > 0:
            ret_6m.append(((closes[idx + 126] - closes[idx]) / closes[idx]) * 100.0)
        if idx + 252 < len(closes) and closes[idx + 252] > 0:
            ret_12m.append(((closes[idx + 252] - closes[idx]) / closes[idx]) * 100.0)

    if not ret_6m and not ret_12m:
        return None

    return {
        "indicator": indicator,
        "rule": f"{indicator} ≥ {eff_threshold:g}" if is_vk else f"{indicator} ≤ {eff_threshold:g}",
        "cooldown_days": cooldown_trading_days,
        "sample_start_date": first_signal_date,
        "count_6m": len(ret_6m),
        "avg_return_6m_pct": round(sum(ret_6m) / len(ret_6m), 1) if ret_6m else None,
        "win_rate_6m_pct": round((sum(1 for r in ret_6m if r > 0) / len(ret_6m)) * 100.0) if ret_6m else None,
        "count_12m": len(ret_12m),
        "avg_return_12m_pct": round(sum(ret_12m) / len(ret_12m), 1) if ret_12m else None,
        "win_rate_12m_pct": round((sum(1 for r in ret_12m if r > 0) / len(ret_12m)) * 100.0) if ret_12m else None,
    }


def compute_forward_valuation(
    per_forward: float | None,
    per_stats: dict,
    us10y_pct: float | None = None,
) -> dict | None:
    """Evaluate 12M forward PER against historical baselines, trailing PER, and US10Y yield."""
    if per_forward is None or per_forward <= 0:
        return None
    fwd = float(per_forward)

    def _gap(ref: float | None) -> float | None:
        if ref is None or ref <= 0:
            return None
        return round(((fwd - ref) / ref) * 100.0, 1)

    ey_raw = 100.0 / fwd
    ey = round(ey_raw, 2)
    yg = round(ey_raw - float(us10y_pct), 2) if us10y_pct is not None else None
    return {
        "per_forward": round(fwd, 2),
        "vs_ttm_pct": _gap(per_stats.get("live")),
        "gap_median_5y_pct": _gap(per_stats.get("median_5y")),
        "gap_median_10y_pct": _gap(per_stats.get("median_10y")),
        "gap_ewma_10y_pct": _gap(per_stats.get("ewma_10y")),
        "gap_10y_pct": _gap(per_stats.get("avg_10y")),
        "gap_5y_pct": _gap(per_stats.get("avg_5y")),
        "earnings_yield_pct": ey,
        "yield_gap_pct": yg,
    }


def compute_eps_anchors(
    annual_rows: list[dict],
    latest_price_date: str | None,
    latest_close: float | None,
    live_per: float | None,
) -> list[dict]:
    """Compute chronological (date, implied_eps) anchors from year-end and live valuations."""
    anchors: list[dict] = []
    sorted_rows = sorted(annual_rows, key=lambda r: int(r["year"]))
    for row in sorted_rows:
        as_of = str(row.get("as_of_date") or "")
        close = row.get("close_price")
        per = row.get("per_ttm")
        if not as_of or close is None or per is None:
            continue
        c_val = float(close)
        p_val = float(per)
        if c_val <= 0 or p_val <= 0:
            continue
        anchors.append(
            {
                "date": as_of,
                "year": int(row["year"]),
                "implied_eps": round(c_val / p_val, 6),
                "close": round(c_val, 2),
                "per_ttm": round(p_val, 2),
            }
        )

    if latest_price_date and latest_close is not None and live_per is not None:
        c_live = float(latest_close)
        p_live = float(live_per)
        if c_live > 0 and p_live > 0:
            live_anchor = {
                "date": latest_price_date,
                "year": int(latest_price_date[:4]),
                "implied_eps": round(c_live / p_live, 6),
                "close": round(c_live, 2),
                "per_ttm": round(p_live, 2),
                "is_live": True,
            }
            if not anchors or latest_price_date > anchors[-1]["date"]:
                anchors.append(live_anchor)
            elif latest_price_date == anchors[-1]["date"]:
                anchors[-1] = live_anchor
    return anchors


def compute_bps_anchors(
    annual_rows: list[dict],
    latest_price_date: str | None,
    latest_close: float | None,
    live_pbr: float | None,
) -> list[dict]:
    """Compute chronological (date, implied_bps) anchors from year-end and live PBR."""
    anchors: list[dict] = []
    sorted_rows = sorted(annual_rows, key=lambda r: int(r["year"]))
    for row in sorted_rows:
        as_of = str(row.get("as_of_date") or "")
        close = row.get("close_price")
        pbr = row.get("pbr")
        if not as_of or close is None or pbr is None:
            continue
        c_val = float(close)
        b_val = float(pbr)
        if c_val <= 0 or b_val <= 0:
            continue
        anchors.append(
            {
                "date": as_of,
                "year": int(row["year"]),
                "implied_bps": round(c_val / b_val, 6),
                "close": round(c_val, 2),
                "pbr": round(b_val, 2),
            }
        )

    if latest_price_date and latest_close is not None and live_pbr is not None:
        c_live = float(latest_close)
        b_live = float(live_pbr)
        if c_live > 0 and b_live > 0:
            live_anchor = {
                "date": latest_price_date,
                "year": int(latest_price_date[:4]),
                "implied_bps": round(c_live / b_live, 6),
                "close": round(c_live, 2),
                "pbr": round(b_live, 2),
                "is_live": True,
            }
            if not anchors or latest_price_date > anchors[-1]["date"]:
                anchors.append(live_anchor)
            elif latest_price_date == anchors[-1]["date"]:
                anchors[-1] = live_anchor
    return anchors


def interpolate_anchor_value(
    target_date: str,
    anchors: list[dict],
    value_key: str = "implied_eps",
) -> float | None:
    """Linearly interpolate an anchor value (implied_eps or implied_bps) at target_date."""
    if not anchors:
        return None
    parsed = sorted(
        [
            (date.fromisoformat(a["date"]).toordinal(), float(a[value_key]))
            for a in anchors
            if a.get("date") and a.get(value_key) is not None and float(a[value_key]) > 0
        ],
        key=lambda x: x[0],
    )
    if not parsed:
        return None
    t_ord = date.fromisoformat(target_date).toordinal()
    if t_ord < parsed[0][0]:
        return None
    if t_ord >= parsed[-1][0]:
        return parsed[-1][1]
    for i in range(len(parsed) - 1):
        d0, v0 = parsed[i]
        d1, v1 = parsed[i + 1]
        if d0 <= t_ord <= d1:
            ratio = (t_ord - d0) / (d1 - d0) if d1 > d0 else 0.0
            return v0 + (v1 - v0) * ratio
    return None


def compute_max_drawdown(values: list[float | None]) -> float | None:
    """Compute peak-to-trough max drawdown % within a given series window."""
    peak: float | None = None
    max_dd = 0.0
    seen = False
    for v in values:
        if v is None or not math.isfinite(float(v)) or float(v) <= 0:
            continue
        fv = float(v)
        seen = True
        if peak is None or fv > peak:
            peak = fv
        elif peak > 0:
            dd = ((fv - peak) / peak) * 100.0
            if dd < max_dd:
                max_dd = dd
    return round(max_dd, 1) if seen else None


def range_to_start_date(range_code: str, anchor: date | None = None) -> str:
    code = range_code.upper()
    if code == "ALL":
        return "1999-01-01"
    ref = anchor or date.today()
    days_map = {"3M": 92, "6M": 184}
    if code in days_map:
        return (ref - timedelta(days=days_map[code])).isoformat()
    years_map = {"1Y": 1, "3Y": 3, "5Y": 5, "10Y": 10}
    years = years_map.get(code, 5)
    return (ref - timedelta(days=365 * years + 10)).isoformat()
