"""S&P 500 11 GICS sector & 8 major theme valuation, macro-fit, and rotation API."""

from __future__ import annotations

import json
from datetime import date, timedelta

from fastapi import APIRouter, Query

from ..config import SECTORS
from ..db import get_connection, init_db
from ..providers.sectors import load_sector_benchmarks
from ..services.analytics import compute_macro_summary

router = APIRouter(prefix="/api", tags=["sectors"])


def _evaluate_macro_regime(conn) -> tuple[dict, dict[str, tuple[str, str]]]:
    """Derive live macro regime signals from SQLite macro_series + CNN_FG and score sector fit."""
    since_10y = (date.today() - timedelta(days=3652)).isoformat()
    macro_stats: dict[str, dict] = {}
    for key in ("WTI", "US10Y", "DXY", "HY_OAS"):
        rows = conn.execute(
            "SELECT trade_date, value FROM macro_series WHERE indicator_key = ? AND trade_date >= ? ORDER BY trade_date ASC",
            (key, since_10y),
        ).fetchall()
        if rows:
            macro_stats[key] = compute_macro_summary([(r["trade_date"], float(r["value"])) for r in rows])

    fg_row = conn.execute(
        "SELECT trade_date, value FROM sentiment_series WHERE indicator = 'CNN_FG' ORDER BY trade_date DESC LIMIT 1"
    ).fetchone()
    fg_val = float(fg_row["value"]) if fg_row else None

    signals: list[str] = []
    pos_reasons: dict[str, list[str]] = {}
    neg_reasons: dict[str, list[str]] = {}

    def _add(target: dict[str, list[str]], tickers: tuple[str, ...], reason: str) -> None:
        for tk in tickers:
            target.setdefault(tk, []).append(reason)

    wti = macro_stats.get("WTI") or {}
    if wti.get("percentile") is not None and wti["percentile"] >= 75:
        signals.append(f"WTI 고유가 (${wti['latest_value']:.0f}, P{wti['percentile']})")
        _add(pos_reasons, ("XLE", "XLB"), "고유가 수혜")
        _add(neg_reasons, ("XLI", "XLY"), "고유가 원가 부담")
    elif wti.get("percentile") is not None and wti["percentile"] <= 25:
        signals.append(f"WTI 저유가 (${wti['latest_value']:.0f}, P{wti['percentile']})")
        _add(pos_reasons, ("XLI", "XLY"), "저유가 원가 절감")
        _add(neg_reasons, ("XLE",), "저유가 이익 압박")

    us10 = macro_stats.get("US10Y") or {}
    if (us10.get("percentile") is not None and us10["percentile"] >= 75) or (
        us10.get("latest_value") is not None and us10["latest_value"] >= 4.3
    ):
        signals.append(f"고금리 (미10년 {us10['latest_value']:.2f}%)")
        _add(pos_reasons, ("XLF", "KRE", "XLE"), "고금리 마진 우호")
        _add(neg_reasons, ("XLRE", "IGV", "ITB"), "고금리 할인율 부담")
    elif us10.get("percentile") is not None and us10["percentile"] <= 30:
        signals.append(f"저금리 (미10년 {us10['latest_value']:.2f}%)")
        _add(pos_reasons, ("XLRE", "XLU", "XLK", "IGV", "ITB", "IBB"), "금리 안정 수혜")

    if fg_val is not None and fg_val <= 28.0:
        signals.append(f"심리 공포 (F&G {fg_val:.1f})")
        _add(pos_reasons, ("XLU", "XLP", "XLV", "ITA"), "공포 구간 방어")
        _add(neg_reasons, ("XLY", "SMH", "AIQ"), "위험회피 변동성")
    elif fg_val is not None and fg_val >= 72.0:
        signals.append(f"심리 탐욕 (F&G {fg_val:.1f})")
        _add(pos_reasons, ("XLK", "SMH", "AIQ", "XLY"), "위험선호 모멘텀")

    dxy = macro_stats.get("DXY") or {}
    if dxy.get("percentile") is not None and dxy["percentile"] >= 78:
        signals.append(f"강달러 (DXY {dxy['latest_value']:.1f})")
        _add(neg_reasons, ("XLB",), "강달러 원자재 압박")

    hy = macro_stats.get("HY_OAS") or {}
    if hy.get("latest_value") is not None and hy["latest_value"] >= 4.5:
        signals.append(f"신용 경계 (HY {hy['latest_value']:.2f}%p)")
        _add(pos_reasons, ("XLP", "XLV", "XLU"), "신용경계 방어")
        _add(neg_reasons, ("KRE", "XLY"), "신용스프레드 부담")

    fit_map: dict[str, tuple[str, str]] = {}
    tailwind_tickers: list[str] = []
    headwind_tickers: list[str] = []
    for spec in SECTORS:
        p_list = pos_reasons.get(spec.ticker, [])
        n_list = neg_reasons.get(spec.ticker, [])
        score = len(p_list) - len(n_list)
        if score > 0:
            fit_map[spec.ticker] = ("tailwind", " · ".join(p_list[:2]))
            tailwind_tickers.append(spec.ticker)
        elif score < 0:
            fit_map[spec.ticker] = ("headwind", " · ".join(n_list[:2]))
            headwind_tickers.append(spec.ticker)
        elif p_list and n_list:
            fit_map[spec.ticker] = ("neutral", f"{p_list[0]} / {n_list[0]}")
        else:
            fit_map[spec.ticker] = ("neutral", "거시 중립")

    regime = {
        "signals": signals,
        "tailwind_tickers": tailwind_tickers,
        "headwind_tickers": headwind_tickers,
    }
    return regime, fit_map


@router.get("/sectors")
def get_sectors(
    tier: str = Query(default="gics", pattern="^(gics|theme|all)$"),
    style: str = Query(default="all", pattern="^(all|growth|cyclical|defensive)$"),
    metric: str = Query(default="forward_per", pattern="^(forward_per|ttm_per|pbr)$"),
    window: str = Query(default="10y", pattern="^(10y|5y)$"),
) -> dict:
    conn = get_connection()
    try:
        latest_rows = {
            r["ticker"]: dict(r)
            for r in conn.execute(
                """
                SELECT s.*
                FROM sector_snapshots s
                INNER JOIN (
                    SELECT ticker, MAX(trade_date) AS mx
                    FROM sector_snapshots
                    GROUP BY ticker
                ) m ON s.ticker = m.ticker AND s.trade_date = m.mx
                """
            ).fetchall()
        }
        benchmarks = load_sector_benchmarks()
        macro_regime, fit_map = _evaluate_macro_regime(conn)

        spy_ref = latest_rows.get("SPY") or {}
        spy_ret_1m = spy_ref.get("ret_1m_pct")
        spy_ret_3m = spy_ref.get("ret_3m_pct")
        spy_ret_ytd = spy_ref.get("ret_ytd_pct")

        def _rs(val: float | None, ref: float | None) -> float | None:
            return round(float(val) - float(ref), 1) if (val is not None and ref is not None) else None

        items = []
        as_of_dates = []
        for spec in SECTORS:
            if tier != "all" and spec.tier != tier:
                continue
            if style != "all" and spec.style != style:
                continue
            snap = latest_rows.get(spec.ticker) or {}
            bm = benchmarks.get(spec.ticker) or {}
            if snap.get("trade_date"):
                as_of_dates.append(snap["trade_date"])

            per_fwd = snap.get("per_forward")
            per_ttm = snap.get("per_ttm")
            pbr = snap.get("pbr")

            bench_fwd_10y = bm.get("bench_fwd_10y")
            bench_fwd_5y = bm.get("bench_fwd_5y")
            bench_pbr_10y = bm.get("bench_pbr_10y")

            if metric == "pbr":
                active_val = pbr
                active_bench = bench_pbr_10y
            elif metric == "ttm_per":
                active_val = per_ttm
                base_fwd = bench_fwd_5y if window == "5y" else bench_fwd_10y
                active_bench = round(base_fwd / 0.88, 1) if base_fwd else None
            else:
                active_val = per_fwd
                active_bench = bench_fwd_5y if window == "5y" else bench_fwd_10y

            gap_pct = (
                round(((float(active_val) - float(active_bench)) / float(active_bench)) * 100.0, 1)
                if (
                    active_val is not None
                    and float(active_val) > 0
                    and active_bench is not None
                    and float(active_bench) > 0
                )
                else None
            )

            ret_1m = snap.get("ret_1m_pct")
            ret_3m = snap.get("ret_3m_pct")
            ret_ytd = snap.get("ret_ytd_pct")

            sparkline = None
            raw_spark = snap.get("sparkline_json")
            if raw_spark:
                try:
                    sparkline = json.loads(raw_spark)
                except Exception:
                    sparkline = None

            fit_status, fit_reason = fit_map.get(spec.ticker, ("neutral", "거시 중립"))

            items.append(
                {
                    "ticker": spec.ticker,
                    "name": spec.name,
                    "korean_name": spec.korean_name,
                    "tier": spec.tier,
                    "parent_sector": spec.parent_sector,
                    "style": spec.style,
                    "primary_metric": spec.primary_metric,
                    "top_holdings": spec.top_holdings,
                    "teach_plain": spec.teach_plain,
                    "trade_date": snap.get("trade_date"),
                    "close": snap.get("close"),
                    "change_1d_pct": snap.get("change_1d_pct"),
                    "ret_1m_pct": ret_1m,
                    "ret_3m_pct": ret_3m,
                    "ret_ytd_pct": ret_ytd,
                    "rs_1m_vs_spy_pct": _rs(ret_1m, spy_ret_1m),
                    "rs_3m_vs_spy_pct": _rs(ret_3m, spy_ret_3m),
                    "rs_ytd_vs_spy_pct": _rs(ret_ytd, spy_ret_ytd),
                    "drawdown_52w_pct": snap.get("drawdown_52w_pct"),
                    "per_ttm": per_ttm,
                    "per_forward": per_fwd,
                    "pbr": pbr,
                    "aum_b": snap.get("aum_b"),
                    "dividend_yield_pct": snap.get("dividend_yield_pct"),
                    "sparkline": sparkline,
                    "macro_fit": fit_status,
                    "macro_fit_reason": fit_reason,
                    "bench_fwd_10y": bench_fwd_10y,
                    "bench_fwd_5y": bench_fwd_5y,
                    "bench_pbr_10y": bench_pbr_10y,
                    "bench_source": bm.get("source"),
                    "active_value": active_val,
                    "active_benchmark": active_bench,
                    "gap_pct": gap_pct,
                }
            )

        # Sort cheapest first (most negative gap_pct at top), nulls last
        items.sort(key=lambda x: (x["gap_pct"] is None, x["gap_pct"] if x["gap_pct"] is not None else 9999.0))

        with_gap = [x for x in items if x["gap_pct"] is not None]
        undervalued_count = sum(1 for x in with_gap if x["gap_pct"] <= -5.0)
        overvalued_count = sum(1 for x in with_gap if x["gap_pct"] >= 5.0)
        cheapest = with_gap[0] if with_gap else None
        priciest = with_gap[-1] if with_gap else None

        visible_tickers = {x["ticker"] for x in items}
        macro_regime_filtered = {
            "signals": macro_regime["signals"],
            "tailwind_tickers": [t for t in macro_regime["tailwind_tickers"] if t in visible_tickers],
            "headwind_tickers": [t for t in macro_regime["headwind_tickers"] if t in visible_tickers],
        }

        return {
            "as_of_date": max(as_of_dates) if as_of_dates else None,
            "tier": tier,
            "style": style,
            "metric": metric,
            "window": "10y" if metric == "pbr" else window,
            "spy_ret_1m_pct": spy_ret_1m,
            "spy_ret_3m_pct": spy_ret_3m,
            "spy_ret_ytd_pct": spy_ret_ytd,
            "macro_regime": macro_regime_filtered,
            "summary": {
                "total": len(items),
                "undervalued_count": undervalued_count,
                "overvalued_count": overvalued_count,
                "cheapest": (
                    {"ticker": cheapest["ticker"], "korean_name": cheapest["korean_name"], "gap_pct": cheapest["gap_pct"]}
                    if cheapest
                    else None
                ),
                "priciest": (
                    {"ticker": priciest["ticker"], "korean_name": priciest["korean_name"], "gap_pct": priciest["gap_pct"]}
                    if priciest
                    else None
                ),
            },
            "sectors": items,
        }
    finally:
        conn.close()
